/** Terminal session shapes shared by the core, the desktop layer and the renderer. */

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

export interface TerminalSessionInfo {
  readonly id: TerminalSessionId;
  readonly title: string;
  readonly cwd: string;
  readonly size: TerminalSize;
  readonly status: TerminalStatus;
  readonly createdAt: number;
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
