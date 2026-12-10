import type { AgentId } from './agents';

/** A request reaches only the work its own terminal's session delegated, never other sessions. */
export type DelegationRequest =
  | {
      readonly op: 'new';
      readonly name: string;
      readonly task: string;
      readonly agent?: AgentId | undefined;
      /** Resolved in the caller's checkout; the project's HEAD if absent. */
      readonly from?: string | undefined;
    }
  | { readonly op: 'list' }
  | { readonly op: 'show'; readonly target: string; readonly lines?: number | undefined }
  | { readonly op: 'send'; readonly target: string; readonly text: string };

export interface DelegateStatus {
  readonly name: string;
  readonly workspaceId: string;
  readonly branch: string;
  readonly path: string;
  readonly agent: string;
  /** `past`: from an earlier app run, not running. */
  readonly state: 'working' | 'waiting' | 'ready' | 'idle' | 'ended' | 'past';
  /** Never inferred from silence; never true of a past session, whose work was cut off. */
  readonly finished: boolean;
  /** Without reports, `finished` stays false until the agent ends. */
  readonly reports: boolean;
  readonly detail: string;
  readonly changes: {
    readonly files: number;
    readonly additions: number;
    readonly deletions: number;
  } | null;
  /** Only with `show`. */
  readonly screen?: string;
}

export type DelegationResponse =
  { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: string };

export const delegationEnv = { socket: 'DISNODO_CONTROL', token: 'DISNODO_SESSION' } as const;
