import type { WorkspaceId } from './workspace';
import type { AccountId } from './accounts';
import type { AgentId } from './agents';

export type TerminalSessionId = string & { readonly __brand: 'TerminalSessionId' };

export interface TerminalSize {
  readonly cols: number;
  readonly rows: number;
}

/** Refused when `ended` (the shell would run it) or `blocked` (it would answer for the developer). */
export type AgentDelivery =
  | { readonly sent: true }
  | { readonly sent: false; readonly reason: 'missing' | 'ended' }
  | { readonly sent: false; readonly reason: 'blocked'; readonly need: string };

export interface TerminalExit {
  readonly exitCode: number;
  readonly signal: number | null;
}

export type TerminalStatus =
  | { readonly kind: 'running'; readonly pid: number }
  | ({ readonly kind: 'exited' } & TerminalExit)
  /** From an earlier app run. `lastSeen`: the agent's unfinished state when that run ended. */
  | { readonly kind: 'past'; readonly lastSeen?: 'working' | 'blocked' };

export type BlockedKind = 'permission' | 'question' | 'auth';

/** Reported through the Program Status Protocol (OSC 7501). */
export type ProgramState =
  | { readonly state: 'idle' | 'done' | 'error' }
  | { readonly state: 'working'; readonly progress?: number }
  | { readonly state: 'blocked'; readonly kind?: BlockedKind; readonly progress?: number };

export type ReportSource = 'agent' | 'unverified';

/** Untrusted. `id` is '' for the root record, else a slash path. */
export type ReportedProgram = ProgramState & {
  readonly id: string;
  readonly app?: string;
  readonly title?: string;
  readonly message?: string;
};

export type ProgramRecord = ReportedProgram & {
  readonly source: ReportSource;
  readonly reporter?: string;
  /** Epoch ms; progress alone does not move it. */
  readonly since: number;
};

export interface TerminalServer {
  readonly port: number;
  /** '127.0.0.1' or '::1'. */
  readonly host: string;
  readonly sessionId: TerminalSessionId;
  readonly title: string;
}

export interface TerminalSessionInfo {
  readonly id: TerminalSessionId;
  readonly workspaceId: WorkspaceId;
  readonly title: string;
  readonly cwd: string;
  readonly size: TerminalSize;
  readonly status: TerminalStatus;
  /** Its place in the list, kept when it reopens. */
  readonly createdAt: number;
  /** When its last process started; it tells one run of a session from the next. */
  readonly startedAt?: number;
  /** The developer's; the title follows it. */
  readonly name?: string | undefined;
  readonly agent?: AgentId;
  /** Fixed when the session is made. Absent means the default. */
  readonly account?: AccountId;
  readonly resumeId?: string;
  /** Kept until the session closes. */
  readonly endedDuring?: 'working' | 'blocked';
  readonly endedAt?: number;
  /** Least recent first. */
  readonly programs: readonly ProgramRecord[];
}

/** `reset` always comes first. */
export type TerminalEvent =
  | { readonly sessionId: TerminalSessionId; readonly kind: 'reset'; readonly snapshot: string }
  | { readonly sessionId: TerminalSessionId; readonly kind: 'data'; readonly data: string }
  | { readonly sessionId: TerminalSessionId; readonly kind: 'exit'; readonly exit: TerminalExit };

/** Larger requests are clamped. */
export const terminalSizeLimits = { minCols: 2, maxCols: 1000, minRows: 1, maxRows: 500 } as const;

export function clampTerminalSize(size: TerminalSize): TerminalSize {
  const clamp = (value: number, min: number, max: number) =>
    Math.min(max, Math.max(min, Math.floor(Number.isFinite(value) ? value : min)));
  return {
    cols: clamp(size.cols, terminalSizeLimits.minCols, terminalSizeLimits.maxCols),
    rows: clamp(size.rows, terminalSizeLimits.minRows, terminalSizeLimits.maxRows),
  };
}

/** In UTF-16 code units, per consumer. */
export const flowHighWatermark = 100_000;
export const flowLowWatermark = 5_000;
export const flowAckBatch = 5_000;
