/** Terminal session shapes shared by the core, the desktop layer and the renderer. */

import type { AgentId, WorkspaceId } from './workspace';

export type TerminalSessionId = string & { readonly __brand: 'TerminalSessionId' };

export interface TerminalSize {
  readonly cols: number;
  readonly rows: number;
}

export interface TerminalExit {
  readonly exitCode: number;
  /** The signal number that ended the process, if any. */
  readonly signal: number | null;
}

export type TerminalStatus =
  { readonly kind: 'running'; readonly pid: number } | ({ readonly kind: 'exited' } & TerminalExit);

/** Why a program cannot continue without the user. */
export type BlockedKind = 'permission' | 'question' | 'auth';

/** A state a program reports about itself through the Program Status Protocol (OSC 7501). */
export type ProgramState =
  | { readonly state: 'idle' | 'done' | 'error' }
  | { readonly state: 'working'; readonly progress?: number }
  | { readonly state: 'blocked'; readonly kind?: BlockedKind; readonly progress?: number };

/**
 * Who wrote a report: the agent Disnodo started in this session, or anything
 * else that can write to the terminal, such as `cat` on a crafted file.
 */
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

/**
 * A report plus what Disnodo saw when it arrived. Records are kept per
 * `(source, id)`, so a report from one source never replaces another's.
 */
export type ProgramRecord = ReportedProgram & {
  readonly source: ReportSource;
  /** The job that had the terminal when the report arrived, for example "tail". */
  readonly reporter?: string;
};

export interface TerminalSessionInfo {
  readonly id: TerminalSessionId;
  /** The workspace whose checkout the session started in. */
  readonly workspaceId: WorkspaceId;
  readonly title: string;
  readonly cwd: string;
  readonly size: TerminalSize;
  readonly status: TerminalStatus;
  readonly createdAt: number;
  /** The agent Disnodo started this session with. */
  readonly agent?: AgentId;
  /**
   * Disnodo saw the agent's job end while its last report said this: the
   * launch shell had replaced itself or exited when the unfinished record was
   * dropped. It stays until the session closes. After the agent ends, nothing
   * that writes to the terminal can be the agent, so nothing clears it.
   */
  readonly endedDuring?: 'working' | 'blocked';
  /**
   * When output stopped, once a program that says it is working has printed
   * nothing for the host's quiet threshold. The next output clears it, and so
   * does the last `working` record going away.
   */
  readonly quietSince?: number;
  /** What programs in the terminal last reported about themselves, least recent first. */
  readonly programs: readonly ProgramRecord[];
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
