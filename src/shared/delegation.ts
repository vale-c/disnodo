import type { AgentId } from './agents';

/**
 * What an agent asks of Disnodo through the `disnodo` command in its terminal. Each request
 * carries the token of the terminal it came from, and reaches only the work that terminal
 * delegated: never the developer's other sessions.
 */
export type DelegationRequest =
  | {
      readonly op: 'new';
      readonly name: string;
      readonly task: string;
      readonly agent?: AgentId | undefined;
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
  /** working, waiting (on the developer), ready (a result or error to read), idle or ended. */
  readonly state: 'working' | 'waiting' | 'ready' | 'idle' | 'ended';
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
