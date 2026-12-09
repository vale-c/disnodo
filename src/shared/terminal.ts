/** Terminal session shapes shared by the core, the desktop layer and the renderer. */

import type { WorkspaceId } from './workspace';
import type { AgentId } from './agents';

export type TerminalSessionId = string & { readonly __brand: 'TerminalSessionId' };

export interface TerminalSize {
  readonly cols: number;
  readonly rows: number;
}

/**
 * What became of text sent to an agent: delivered, or refused because the session is gone, its
 * agent has ended (its terminal is then a shell that would run the text) or the agent waits on
 * the developer, whose answer the text must not become.
 */
export type AgentDelivery =
  | { readonly sent: true }
  | { readonly sent: false; readonly reason: 'missing' | 'ended' }
  | { readonly sent: false; readonly reason: 'blocked'; readonly need: string };

export interface TerminalExit {
  readonly exitCode: number;
  /** The signal number that ended the process, if any. */
  readonly signal: number | null;
}

export type TerminalStatus =
  | { readonly kind: 'running'; readonly pid: number }
  | ({ readonly kind: 'exited' } & TerminalExit)
  /**
   * From an earlier run of the app. Its records were kept, its screen was not.
   * `lastSeen` is the state the agent's last unfinished record was in when the
   * app ended: Disnodo did not see the agent end.
   */
  | { readonly kind: 'past'; readonly lastSeen?: 'working' | 'blocked' };

/** Why a program cannot continue without the user. */
export type BlockedKind = 'permission' | 'question' | 'auth';

/** A state a program reports about itself through the Program Status Protocol (OSC 7501). */
export type ProgramState =
  | { readonly state: 'idle' | 'done' | 'error' }
  | { readonly state: 'working'; readonly progress?: number }
  | { readonly state: 'blocked'; readonly kind?: BlockedKind; readonly progress?: number };

/** Who wrote a report: the agent Disnodo started, or anything else that writes to the terminal. */
export type ReportSource = 'agent' | 'unverified';

/**
 * What a program wrote for one record. `id` is '' for the root record and a
 * slash path for child records. Everything here is untrusted program output.
 */
export type ReportedProgram = ProgramState & {
  readonly id: string;
  readonly app?: string;
  readonly title?: string;
  readonly message?: string;
};

export type ProgramRecord = ReportedProgram & {
  readonly source: ReportSource;
  readonly reporter?: string;
  /** When the record took its present state, kind and words, in epoch ms. Progress alone does not move it. */
  readonly since: number;
};

/** A loopback port that a process started from a terminal listens on. */
export interface TerminalServer {
  readonly port: number;
  /** '127.0.0.1' or '::1'. */
  readonly host: string;
  readonly sessionId: TerminalSessionId;
  /** The terminal's title, which says what started it. */
  readonly title: string;
}

export interface TerminalSessionInfo {
  readonly id: TerminalSessionId;
  /** The workspace whose checkout the session started in. */
  readonly workspaceId: WorkspaceId;
  readonly title: string;
  readonly cwd: string;
  readonly size: TerminalSize;
  readonly status: TerminalStatus;
  readonly createdAt: number;
  readonly agent?: AgentId;
  /** The agent's own session id, kept so the session can be resumed after a quit. */
  readonly resumeId?: string;
  /**
   * The state the agent's last unfinished record was in when its job ended.
   * Kept until the session closes.
   */
  readonly endedDuring?: 'working' | 'blocked';
  /** When `endedDuring` was seen, in epoch ms. */
  readonly endedAt?: number;
  /** What programs in the terminal last reported about themselves, least recent first. */
  readonly programs: readonly ProgramRecord[];
  /** Runs in the session runtime, so it keeps running when Disnodo quits. */
  readonly persistent?: true;
}

/**
 * Ordered output for one attached session. `reset` always comes first and
 * carries the serialized screen and scrollback; `data` continues from it.
 */
export type TerminalEvent =
  | { readonly sessionId: TerminalSessionId; readonly kind: 'reset'; readonly snapshot: string }
  | { readonly sessionId: TerminalSessionId; readonly kind: 'data'; readonly data: string }
  | { readonly sessionId: TerminalSessionId; readonly kind: 'exit'; readonly exit: TerminalExit };

/** Bounds accepted for a terminal grid; larger requests are clamped. */
export const terminalSizeLimits = { minCols: 2, maxCols: 1000, minRows: 1, maxRows: 500 } as const;

/**
 * Flow control, measured in UTF-16 code units. The runtime pauses a session's
 * process once any consumer has this many unacknowledged characters…
 */
export const flowHighWatermark = 100_000;
/** …and resumes it once every consumer is back under this many. */
export const flowLowWatermark = 5_000;
/** Consumers acknowledge parsed output in batches of at least this size. */
export const flowAckBatch = 5_000;
