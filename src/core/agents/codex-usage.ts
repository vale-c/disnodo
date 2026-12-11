import { z } from 'zod';
import type {
  AccountQuota,
  AccountTokenActivity,
  QuotaGroup,
  QuotaRestriction,
  QuotaWindow,
  UnavailableQuota,
} from '@shared/usage';
import { runUsageProcess, type UsageProcess } from './usage-process';

const label = z.string().trim().min(1).max(120).nullish().catch(undefined);
const windowShape = z
  .object({
    usedPercent: z.number().min(0).max(100),
    windowDurationMins: z.number().int().positive().nullish().catch(undefined),
    resetsAt: z.number().int().min(1).max(8_640_000_000_000).nullish().catch(undefined),
  })
  .nullish()
  .catch(undefined);
const bucketShape = z.object({
  limitId: label,
  limitName: label,
  primary: windowShape,
  secondary: windowShape,
  rateLimitReachedType: label,
});
const quotaShape = z.object({
  rateLimits: z.unknown().optional(),
  rateLimitsByLimitId: z.record(z.string().min(1).max(120), z.unknown()).nullish().catch(undefined),
  ordinaryUsageAllowed: z.boolean().nullish().catch(undefined),
});

export function parseCodexQuota(value: unknown): AccountQuota {
  const parsed = quotaShape.safeParse(value);
  if (!parsed.success) return { kind: 'unavailable', reason: 'failed' };

  const { rateLimits, rateLimitsByLimitId, ordinaryUsageAllowed } = parsed.data;
  const groups = new Map<string, QuotaGroup>();
  const add = (raw: unknown, fallbackId: string) => {
    const bucket = bucketShape.safeParse(raw);
    if (!bucket.success) return;
    const { limitId, limitName } = bucket.data;
    const id = limitId ?? fallbackId;
    if (groups.has(id)) return;
    const windows = (['primary', 'secondary'] as const).flatMap((key): QuotaWindow[] => {
      const window = bucket.data[key];
      if (!window) return [];
      return [
        {
          id: key,
          name: windowName(window.windowDurationMins, key),
          kind: 'measured',
          remainingPercent: 100 - window.usedPercent,
          ...(typeof window.resetsAt === 'number' && { resetsAt: window.resetsAt * 1000 }),
        },
      ];
    });
    if (windows.length > 0) {
      groups.set(id, {
        id,
        name: limitName ?? (id === 'codex' ? 'Included quota' : id),
        windows,
      });
    }
  };
  for (const [id, bucket] of Object.entries(rateLimitsByLimitId ?? {})) add(bucket, id);
  add(rateLimits, 'codex');
  const restriction =
    ordinaryUsageAllowed === false
      ? quotaRestriction(rateLimits ?? rateLimitsByLimitId?.['codex'])
      : undefined;
  return groups.size > 0 || restriction
    ? {
        kind: 'available',
        groups: [...groups.values()],
        ...(restriction && { restriction }),
      }
    : { kind: 'unavailable', reason: rateLimits === undefined ? 'failed' : 'no-quota' };
}

function quotaRestriction(includedQuota: unknown): QuotaRestriction {
  switch (bucketShape.safeParse(includedQuota).data?.rateLimitReachedType) {
    case 'rate_limit_reached':
      return 'included-quota-exhausted';
    case 'workspace_owner_credits_depleted':
      return 'workspace-credits-depleted';
    case 'workspace_member_credits_depleted':
      return 'workspace-member-credits-depleted';
    case 'workspace_owner_usage_limit_reached':
      return 'workspace-spend-cap';
    case 'workspace_member_usage_limit_reached':
      return 'workspace-member-spend-cap';
    case null:
    case undefined:
    default:
      return 'included-usage-unavailable';
  }
}

function windowName(mins: number | null | undefined, key: 'primary' | 'secondary'): string {
  if (mins === undefined || mins === null)
    return key === 'primary' ? 'Primary window' : 'Secondary window';
  if (mins === 7 * 24 * 60) return 'Weekly';
  if (mins % (24 * 60) === 0) return `${mins / (24 * 60)}d`;
  if (mins % 60 === 0) return `${mins / 60}h`;
  return `${mins} min`;
}

const tokenCount = z.number().int().nonnegative();
const activityShape = z.object({
  summary: z
    .object({
      lifetimeTokens: tokenCount.nullish().catch(undefined),
    })
    .nullish()
    .catch(undefined),
  dailyUsageBuckets: z.array(z.unknown()).nullish().catch(undefined),
});
const dailyBucket = z.object({ startDate: z.iso.date(), tokens: tokenCount });

export function parseCodexActivity(value: unknown): AccountTokenActivity | undefined {
  const parsed = activityShape.safeParse(value);
  if (!parsed.success) return undefined;
  const { summary, dailyUsageBuckets } = parsed.data;
  const daily = new Map<string, number>();
  for (const raw of dailyUsageBuckets ?? []) {
    const bucket = dailyBucket.safeParse(raw);
    if (bucket.success && !daily.has(bucket.data.startDate)) {
      daily.set(bucket.data.startDate, bucket.data.tokens);
    }
  }
  const lifetimeTokens = summary?.lifetimeTokens;
  if (daily.size === 0 && typeof lifetimeTokens !== 'number') return undefined;
  return {
    daily: [...daily]
      .sort(([first], [second]) => second.localeCompare(first))
      .map(([date, tokens]) => ({
        date,
        tokens,
      })),
    ...(typeof lifetimeTokens === 'number' && { lifetimeTokens }),
  };
}

const response = z.object({
  id: z.number(),
  method: z.undefined().optional(),
  result: z.unknown().optional(),
  error: z.object({ code: z.number(), message: z.string() }).optional(),
});

function failureFor(error: { code: number; message: string }): UnavailableQuota {
  if (error.code === -32601) return 'unsupported';
  if (
    error.code === -32600 &&
    /(?:codex account|chatgpt) authentication required/i.test(error.message)
  ) {
    return 'sign-in';
  }
  return 'failed';
}

const initialize = {
  id: 1,
  method: 'initialize',
  params: { clientInfo: { name: 'disnodo', title: 'Disnodo', version: '0.1.0' } },
};

export async function readCodexUsage(process: UsageProcess) {
  let quota: AccountQuota | undefined;
  let tokenActivity: AccountTokenActivity | undefined;
  let activityAnswered = false;
  let initialized = false;
  let buffer = '';
  const { end } = await runUsageProcess(
    process,
    ['--no-daemon', 'app-server', '--listen', 'stdio://'],
    (chunk, send) => {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        let body: unknown;
        try {
          body = JSON.parse(line);
        } catch {
          continue;
        }
        const parsed = response.safeParse(body);
        if (!parsed.success) continue;
        const { id, error, result } = parsed.data;
        if (id === 1 && !initialized) {
          if (error || result === undefined || result === null) return true;
          initialized = true;
          send({ method: 'initialized' });
          send({
            id: 2,
            method: 'account/rateLimits/read',
            params: { excludeResetCreditDetails: true },
          });
          send({ id: 3, method: 'account/usage/read' });
        }
        if (initialized && id === 2) {
          quota ??= error
            ? { kind: 'unavailable', reason: failureFor(error) }
            : parseCodexQuota(result);
        }
        if (initialized && id === 3 && !activityAnswered) {
          if (!error) tokenActivity = parseCodexActivity(result);
          activityAnswered = true;
        }
      }
      return quota !== undefined && activityAnswered;
    },
    initialize,
  );
  const reason = end === 'timeout' ? 'timed-out' : 'failed';
  return {
    quota: quota ?? ({ kind: 'unavailable', reason } satisfies AccountQuota),
    ...(tokenActivity !== undefined && { tokenActivity }),
  };
}
