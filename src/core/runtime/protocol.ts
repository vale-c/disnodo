import { createHash } from 'node:crypto';
import { z } from 'zod';
import { agentIds } from '@shared/agents';
import type {
  AgentDelivery,
  TerminalExit,
  TerminalSessionId,
  TerminalSessionInfo,
} from '@shared/terminal';
import type { WorkspaceId } from '@shared/workspace';
import type { ProcessExit } from '../process/owned-process';

// One JSON message per line, over TLS on a Unix socket.

/** Part of the socket's name: bump it only for a change an older runtime or app cannot read. */
export const protocolVersion = 1;

export const maxLineLength = 32 * 1024 * 1024;
export const maxHelloLength = 1024;
export const keyLength = 32;

/** Pre-shared key with an ephemeral ECDH exchange; OpenSSL and Electron's BoringSSL both offer it. */
export const tlsOptions = {
  minVersion: 'TLSv1.2',
  maxVersion: 'TLSv1.2',
  ciphers: 'ECDHE-PSK-CHACHA20-POLY1305',
} as const;

/** Names a key in the handshake without revealing it. */
export function keyId(key: Buffer): string {
  return createHash('sha256')
    .update('disnodo-runtime-key\n')
    .update(key)
    .digest('hex')
    .slice(0, 32);
}

const sessionId = z.uuid().transform((id) => id as TerminalSessionId);
const size = z.object({ cols: z.number().int().positive(), rows: z.number().int().positive() });

export const hello = z.object({ t: z.literal('hello'), protocol: z.number().int() });

const launchSpec = z.object({
  file: z.string().min(1),
  args: z.array(z.string()),
  cwd: z.string().min(1),
  env: z.record(z.string(), z.string()),
  workspaceId: z.uuid().transform((id) => id as WorkspaceId),
  name: z.string().optional(),
  agent: z.enum(agentIds).optional(),
  resumeId: z.string().optional(),
  paste: z.string().optional(),
});

const attachment = z.number().int().nonnegative();

const serviceSpec = z.object({
  workspaceId: z.uuid().transform((id) => id as WorkspaceId),
  command: z.string().min(1),
  cwd: z.string().min(1),
  env: z.record(z.string(), z.string()),
});
const serviceId = z.uuid();

export const call = z.intersection(
  z.object({ t: z.literal('call'), seq: z.number().int().nonnegative() }),
  z.discriminatedUnion('op', [
    z.object({ op: z.literal('rotated') }),
    z.object({ op: z.literal('create'), id: sessionId, spec: launchSpec, size }),
    z.object({ op: z.literal('write'), id: sessionId, data: z.string(), binary: z.boolean() }),
    z.object({ op: z.literal('paste'), id: sessionId, text: z.string(), submit: z.boolean() }),
    z.object({ op: z.literal('resize'), id: sessionId, size }),
    z.object({ op: z.literal('kill'), id: sessionId, signal: z.string().regex(/^SIG[A-Z0-9]+$/) }),
    z.object({ op: z.literal('rename'), id: sessionId, name: z.string() }),
    z.object({ op: z.literal('setResumeId'), id: sessionId, resumeId: z.string() }),
    z.object({ op: z.literal('foregroundJob'), id: sessionId }),
    z.object({ op: z.literal('screenText'), id: sessionId, count: z.number().int().positive() }),
    z.object({ op: z.literal('agentRunning'), id: sessionId }),
    z.object({ op: z.literal('sendToAgent'), id: sessionId, text: z.string() }),
    z.object({ op: z.literal('attach'), id: sessionId, attachment }),
    z.object({ op: z.literal('detach'), attachment }),
    z.object({ op: z.literal('ack'), attachment, chars: z.number().int().nonnegative() }),
    z.object({ op: z.literal('end'), id: sessionId, graceMs: z.number().int().nonnegative() }),
    z.object({ op: z.literal('dispose'), id: sessionId }),
    z.object({ op: z.literal('serviceStart'), id: serviceId, spec: serviceSpec }),
    z.object({
      op: z.literal('serviceStop'),
      id: serviceId,
      graceMs: z.number().int().nonnegative(),
    }),
    z.object({ op: z.literal('shutdown') }),
  ]),
);
export type Call = z.output<typeof call>;
export type CallRequest<Op extends Call['op']> = { op: Op } & Omit<
  Extract<Call, { op: Op }>,
  't' | 'seq' | 'op'
>;

export type RuntimeMessage =
  | { readonly t: 'refused'; readonly reason: string }
  | {
      readonly t: 'ready';
      readonly runtime: RuntimeIdentity;
      readonly sessions: readonly TerminalSessionInfo[];
      /** Absent from a runtime built before it ran services. */
      readonly services?: readonly ServiceInfo[];
      /** The old key works until the app confirms it stored this one (`rotated`). */
      readonly nextKey: string;
    }
  | { readonly t: 'result'; readonly seq: number; readonly ok: true; readonly value: unknown }
  | { readonly t: 'result'; readonly seq: number; readonly ok: false; readonly error: string }
  | { readonly t: 'info'; readonly info: TerminalSessionInfo }
  | { readonly t: 'gone'; readonly id: TerminalSessionId }
  | { readonly t: 'reset'; readonly attachment: number; readonly snapshot: string }
  | { readonly t: 'data'; readonly attachment: number; readonly data: string }
  | { readonly t: 'exit'; readonly attachment: number; readonly exit: TerminalExit }
  | { readonly t: 'serviceOutput'; readonly id: string; readonly text: string }
  | { readonly t: 'serviceExit'; readonly id: string; readonly exit: ProcessExit }
  | { readonly t: 'replaced' };

export interface RuntimeIdentity {
  readonly pid: number;
  readonly protocol: number;
  readonly build: string;
  readonly startedAt: number;
}

export interface ServiceInfo {
  readonly id: string;
  readonly workspaceId: WorkspaceId;
  readonly group: number;
  readonly output: string;
  readonly exit: ProcessExit | null;
}

/** What each call answers with; calls not listed answer null. */
export interface CallResult {
  readonly foregroundJob: string | null;
  readonly screenText: string;
  readonly agentRunning: boolean;
  readonly sendToAgent: AgentDelivery;
  readonly create: TerminalSessionInfo;
  readonly serviceStart: ServiceInfo;
  readonly serviceStop: { readonly escalated: boolean };
}
export type ResultOf<Op extends Call['op']> = Op extends keyof CallResult ? CallResult[Op] : null;

/** Splits a byte stream into lines; a pending line longer than `limit()` is dropped with `onOverflow`. */
export function lineReader(
  onLine: (line: string) => void,
  onOverflow: () => void,
  limit: () => number = () => maxLineLength,
) {
  let pending = '';
  return (chunk: Buffer | string): void => {
    const start = pending.length;
    pending += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    let from = 0;
    let index = pending.indexOf('\n', start);
    while (index !== -1) {
      const line = pending.slice(from, index);
      from = index + 1;
      if (line) onLine(line);
      index = pending.indexOf('\n', from);
    }
    pending = pending.slice(from);
    if (pending.length > limit()) {
      pending = '';
      onOverflow();
    }
  };
}
