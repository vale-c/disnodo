import type { AgentId } from './agents';

/**
 * What an agent asks of Disnodo through the `disnodo` command in its terminal. Each request
 * carries the token of the terminal it came from, and reaches only the work that terminal's
 * session delegated: never the developer's other sessions.
 */
export type DelegationRequest =
  | {
      readonly op: 'new';
      readonly name: string;
      readonly task: string;
      readonly agent?: AgentId | undefined;
      /** A commit to start from, as the caller's checkout names it; the project's HEAD if absent. */
      readonly from?: string | undefined;
    }
  | { readonly op: 'list' }
  | { readonly op: 'show'; readonly target: string; readonly lines?: number | undefined }
  | { readonly op: 'send'; readonly target: string; readonly text: string };

/** One piece of delegated work, as the delegating agent sees it. */
export interface DelegateStatus {
  readonly name: string;
  readonly workspaceId: string;
  readonly branch: string;
  readonly path: string;
  readonly agent: string;
  /**
   * working, waiting (on the developer), ready (a result or error to read), idle, ended, or
   * past: its agent ended with an earlier run of the app and is not running until resumed.
   */
  readonly state: 'working' | 'waiting' | 'ready' | 'idle' | 'ended' | 'past';
  /**
   * Whether the agent is done with what it was last given: it ended, it waits on the developer,
   * or it reported finishing a turn or was seen working since. Never inferred from silence,
   * and never true of a past session, whose work was cut off.
   */
  readonly finished: boolean;
  /**
   * Whether this agent reports its activity: a native agent, or another once it has. Without
   * reports, `finished` stays false until the agent ends.
   */
  readonly reports: boolean;
  /** What the agent last reported, such as the question it asks. */
  readonly detail: string;
  readonly changes: {
    readonly files: number;
    readonly additions: number;
    readonly deletions: number;
  } | null;
  /** The end of the agent's screen, with `show`. */
  readonly screen?: string;
}

export type DelegationResponse =
  { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: string };

/** Environment variables a Disnodo terminal carries for the `disnodo` command. */
export const delegationEnv = { socket: 'DISNODO_CONTROL', token: 'DISNODO_SESSION' } as const;
