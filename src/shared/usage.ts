import type { AgentId } from './agents';

export type UnavailableQuota =
  'native-only' | 'missing-cli' | 'sign-in' | 'unsupported' | 'no-quota' | 'timed-out' | 'failed';

export interface QuotaGroup {
  readonly id: string;
  readonly name: string;
  readonly blocked?: true;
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

export type AccountQuota =
  | {
      readonly kind: 'available';
      readonly groups: readonly QuotaGroup[];
      readonly ordinaryUsageBlocked?: true;
    }
  | { readonly kind: 'unavailable'; readonly reason: UnavailableQuota };

export interface AccountTokenActivity {
  readonly daily: readonly { readonly date: string; readonly tokens: number }[];
  readonly lifetimeTokens?: number;
}

export interface AgentUsage {
  readonly agent: AgentId;
  readonly checkedAt: number;
  readonly quota: AccountQuota;
  readonly tokenActivity?: AccountTokenActivity;
}
