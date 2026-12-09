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

/**
 * The persistent runtime's wire protocol: one JSON message per line, over TLS on a Unix socket.
 *
 * Bump it only for a change an older runtime or app cannot read. Additions that both sides can
 * ignore keep it. It is part of the socket's name, so an app never talks to a runtime that speaks
 * another version; it finds one by its identity file instead (see `endpoint.ts`).
 */
export const protocolVersion = 1;

/** A line longer than this is not one the app sends: pasted input is capped well below it. */
export const maxLineLength = 32 * 1024 * 1024;

/** Before the app has said hello, nothing longer is expected. */
export const maxHelloLength = 1024;

/** Bytes of the shared key that authenticates the app to the runtime and the runtime to the app. */
export const keyLength = 32;

/**
 * TLS 1.2 with the key as a pre-shared key and an ephemeral ECDH exchange. Each side proves the
 * key in the handshake, everything after is encrypted and authenticated, so a process that sits
 * between them on the socket reads and changes nothing, and a recorded stream stays unreadable
 * even once the key is known. OpenSSL and Electron's BoringSSL both offer this suite.
 */
export const tlsOptions = {
  minVersion: 'TLSv1.2',
  maxVersion: 'TLSv1.2',
  ciphers: 'ECDHE-PSK-CHACHA20-POLY1305',
} as const;

/** Names a key in the handshake without revealing it, so the runtime knows which one to use. */
export function keyId(key: Buffer): string {
  return createHash('sha256')
    .update('disnodo-runtime-key\n')
    .update(key)
    .digest('hex')
    .slice(0, 32);
}

const sessionId = z.uuid().transform((id) => id as TerminalSessionId);
const size = z.object({ cols: z.number().int().positive(), rows: z.number().int().positive() });

/** The app's first message once TLS is up. Anything else closes the connection. */
export const hello = z.object({ t: z.literal('hello'), protocol: z.number().int() });

export const launchSpec = z.object({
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

/** A recipe's service, which the runtime runs as a process group it owns. */
export const serviceSpec = z.object({
  workspaceId: z.uuid().transform((id) => id as WorkspaceId),
  command: z.string().min(1),
  cwd: z.string().min(1),
  env: z.record(z.string(), z.string()),
});
export type ServiceSpec = z.output<typeof serviceSpec>;
const serviceId = z.uuid();

/** A call from the authenticated app. The runtime answers each with a `result`. */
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
export type CallOf<Op extends Call['op']> = Omit<Extract<Call, { op: Op }>, 't' | 'seq'>;

/** What the runtime sends, over TLS the runtime could only complete holding the key. */
export type RuntimeMessage =
  | { readonly t: 'refused'; readonly reason: string }
  | {
      readonly t: 'ready';
      readonly runtime: RuntimeIdentity;
      readonly sessions: readonly TerminalSessionInfo[];
      /** The services it runs, running or exited. Absent from a runtime that runs none. */
      readonly services?: readonly ServiceInfo[];
      /** The key to keep from now on. The old one works until the app confirms it stored this. */
      readonly nextKey: string;
    }
  | { readonly t: 'result'; readonly seq: number; readonly ok: true; readonly value: unknown }
  | { readonly t: 'result'; readonly seq: number; readonly ok: false; readonly error: string }
  | { readonly t: 'info'; readonly info: TerminalSessionInfo }
  /** The session was disposed and its process has exited. */
  | { readonly t: 'gone'; readonly id: TerminalSessionId }
  | { readonly t: 'reset'; readonly attachment: number; readonly snapshot: string }
  | { readonly t: 'data'; readonly attachment: number; readonly data: string }
  | { readonly t: 'exit'; readonly attachment: number; readonly exit: TerminalExit }
  | { readonly t: 'serviceOutput'; readonly id: string; readonly text: string }
  | { readonly t: 'serviceExit'; readonly id: string; readonly exit: ProcessExit }
  /** Another app authenticated: this connection no longer controls the runtime. */
  | { readonly t: 'replaced' };

export interface RuntimeIdentity {
  readonly pid: number;
  readonly protocol: number;
  /** The app build that started it, e.g. `0.4.0+abc1234`. */
  readonly build: string;
  readonly startedAt: number;
}

export interface ServiceInfo {
  readonly id: string;
  readonly workspaceId: WorkspaceId;
  readonly group: number;
  /** The most recent output, bounded. */
  readonly output: string;
  readonly exit: ProcessExit | null;
}

export interface CallResult {
  readonly foregroundJob: string | null;
  readonly screenText: string;
  readonly agentRunning: boolean;
  readonly sendToAgent: AgentDelivery;
  readonly create: TerminalSessionInfo;
  readonly serviceStart: ServiceInfo;
  readonly serviceStop: { readonly escalated: boolean };
}

/**
 * Splits a byte stream into lines, refusing one longer than `limit()`, which may shrink or grow
 * as the connection moves on. Each chunk is searched once.
 */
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
