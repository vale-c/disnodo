import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { agentIds } from '@shared/agents';
import type {
  AgentDelivery,
  TerminalExit,
  TerminalSessionId,
  TerminalSessionInfo,
} from '@shared/terminal';
import type { WorkspaceId } from '@shared/workspace';

/**
 * The persistent runtime's wire protocol: one JSON message per line over a Unix socket.
 *
 * Bump it only for a change an older runtime or app cannot read. Additions that both sides can
 * ignore keep it. It is part of the socket's name, so an app never talks to a runtime that speaks
 * another version; it finds one by its identity file instead (see `endpoint.ts`).
 */
export const protocolVersion = 1;

/** A line longer than this is not one the app sends: pasted input is capped well below it. */
export const maxLineLength = 32 * 1024 * 1024;

/** Bytes of the shared key that authenticates the app to the runtime and the runtime to the app. */
export const keyLength = 32;

/**
 * Proof of the key without revealing it: an HMAC over both sides' nonces, in an order and with a
 * role that make a proof useless in the other direction or another handshake.
 */
export function proof(key: Buffer, role: 'runtime' | 'app', mine: string, theirs: string): string {
  return createHmac('sha256', key)
    .update(`disnodo-runtime\n${role}\n${mine}\n${theirs}`)
    .digest('hex');
}

export function proofMatches(expected: string, given: string): boolean {
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(given, 'hex');
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}

const nonce = z.string().regex(/^[0-9a-f]{64}$/);
const hex = z.string().regex(/^[0-9a-f]{64}$/);
const sessionId = z.uuid().transform((id) => id as TerminalSessionId);
const size = z.object({ cols: z.number().int().positive(), rows: z.number().int().positive() });

/** What the app sends before it is authenticated. Anything else closes the connection. */
export const hello = z.object({ t: z.literal('hello'), protocol: z.number().int(), nonce });
export const auth = z.object({ t: z.literal('auth'), proof: hex });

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
    z.object({ op: z.literal('shutdown') }),
  ]),
);
export type Call = z.output<typeof call>;
export type CallOf<Op extends Call['op']> = Omit<Extract<Call, { op: Op }>, 't' | 'seq'>;

/** What the runtime sends. The app trusts it only after the runtime has proved the key. */
export type RuntimeMessage =
  | {
      readonly t: 'challenge';
      readonly protocol: number;
      readonly nonce: string;
      /** One proof per key the runtime accepts: the current one, and one being rotated in. */
      readonly proofs: readonly string[];
    }
  | { readonly t: 'refused'; readonly reason: string }
  | {
      readonly t: 'ready';
      readonly runtime: RuntimeIdentity;
      readonly sessions: readonly TerminalSessionInfo[];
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
  /** Another app authenticated: this connection no longer controls the runtime. */
  | { readonly t: 'replaced' };

export interface RuntimeIdentity {
  readonly pid: number;
  readonly protocol: number;
  /** The app build that started it, e.g. `0.4.0+abc1234`. */
  readonly build: string;
  readonly startedAt: number;
}

export interface CallResult {
  readonly foregroundJob: string | null;
  readonly screenText: string;
  readonly agentRunning: boolean;
  readonly sendToAgent: AgentDelivery;
  readonly create: TerminalSessionInfo;
}

/** Splits a byte stream into lines, refusing one longer than `maxLineLength`. */
export function lineReader(onLine: (line: string) => void, onOverflow: () => void) {
  let pending = '';
  return (chunk: Buffer | string): void => {
    pending += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    let index;
    while ((index = pending.indexOf('\n')) !== -1) {
      const line = pending.slice(0, index);
      pending = pending.slice(index + 1);
      if (line) onLine(line);
    }
    if (pending.length > maxLineLength) {
      pending = '';
      onOverflow();
    }
  };
}
