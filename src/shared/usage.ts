import type { AccountId } from './accounts';
import type { AgentId } from './agents';

export type UnavailableQuota =
  'missing-cli' | 'sign-in' | 'unsupported' | 'no-quota' | 'timed-out' | 'failed';

export interface QuotaGroup {
  readonly id: string;
  readonly name: string;
  readonly windows: readonly QuotaWindow[];
}

export type QuotaWindow = {
  readonly id: string;
  readonly name: string;
  readonly resetsAt?: number;
} & (
  | { readonly kind: 'measured'; readonly remainingPercent: number }
  | { readonly kind: 'disabled' | 'unknown' }
);

export type QuotaRestriction =
  | 'included-quota-exhausted'
  | 'workspace-credits-depleted'
  | 'workspace-member-credits-depleted'
  | 'workspace-spend-cap'
  | 'workspace-member-spend-cap'
  | 'included-usage-unavailable';

export type AccountQuota =
  | {
      readonly kind: 'available';
      readonly groups: readonly QuotaGroup[];
      readonly restriction?: QuotaRestriction;
    }
  | { readonly kind: 'unavailable'; readonly reason: UnavailableQuota };

export interface AccountTokenActivity {
  readonly daily: readonly { readonly date: string; readonly tokens: number }[];
  readonly lifetimeTokens?: number;
}

export interface AccountCreditActivity {
  readonly onDemandUsedUsd?: number;
  readonly prepaidBalanceUsd?: number;
}

export interface AgentUsage {
  readonly agent: AgentId;
  readonly checkedAt: number;
  readonly quota: AccountQuota;
  readonly tokenActivity?: AccountTokenActivity;
  readonly creditActivity?: AccountCreditActivity;
}

/** What Disnodo last read for one account. No `usage` yet means that it never answered. */
export interface UsageReading {
  readonly agent: AgentId;
  readonly account: AccountId;
  readonly checking: boolean;
  readonly usage?: AgentUsage;
  /** Why the latest check failed, when `usage` is still the answer from before it. */
  readonly refreshFailure?: UnavailableQuota;
}
