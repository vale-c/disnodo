import { z } from 'zod';
import type { AccountQuota, QuotaWindow } from '@shared/usage';
import { readUsageMessages, type UsageProcess } from './usage-process';

const timestamp = z.iso.datetime({ offset: true }).nullish().catch(undefined);
const cents = z.object({ val: z.number().int().nonnegative() }).nullish().catch(undefined);
const billing = z.object({
  config: z
    .object({
      creditUsagePercent: z.number().min(0).max(100).nullish().catch(undefined),
      currentPeriod: z
        .object({ type: z.string().optional(), end: timestamp })
        .nullish()
        .catch(undefined),
      monthlyLimit: cents,
      used: cents,
      billingPeriodEnd: timestamp,
      onDemandUsed: cents,
      prepaidBalance: cents,
    })
    .nullish(),
});

interface GrokUsage {
  readonly quota: AccountQuota;
  readonly creditActivity?: {
    readonly onDemandUsedUsd?: number;
    readonly prepaidBalanceUsd?: number;
  };
}

export function parseGrokUsage(value: unknown): GrokUsage {
  const result = billing.safeParse(value);
  if (!result.success) return { quota: { kind: 'unavailable', reason: 'failed' } };
  const config = result.data.config;
  if (!config) return { quota: { kind: 'unavailable', reason: 'no-quota' } };

  const used = config.used?.val;
  const monthlyLimit = config.monthlyLimit?.val;
  const legacyMonthly =
    !config.currentPeriod && used !== undefined && monthlyLimit !== undefined && monthlyLimit > 0;
  const usedPercent =
    config.creditUsagePercent ??
    (legacyMonthly ? Math.min((used / monthlyLimit) * 100, 100) : undefined);
  const period = config.currentPeriod?.type;
  const end = config.currentPeriod ? config.currentPeriod.end : config.billingPeriodEnd;
  const resetsAt = end ? Date.parse(end) : undefined;
  const name =
    period === 'USAGE_PERIOD_TYPE_WEEKLY'
      ? 'Weekly'
      : period === 'USAGE_PERIOD_TYPE_MONTHLY' || (!period && legacyMonthly)
        ? 'Monthly'
        : 'Current period';
  const base = { id: 'grok-plan', name, ...(resetsAt !== undefined && { resetsAt }) };
  const window: QuotaWindow =
    usedPercent === undefined
      ? { ...base, kind: 'unknown' }
      : { ...base, kind: 'measured', remainingPercent: 100 - usedPercent };
  const quota: AccountQuota =
    usedPercent === undefined && resetsAt === undefined
      ? { kind: 'unavailable', reason: 'no-quota' }
      : { kind: 'available', groups: [{ id: 'grok', name: 'Included quota', windows: [window] }] };

  const onDemandUsed = config.onDemandUsed?.val;
  const prepaidBalance = config.prepaidBalance?.val;
  return {
    quota,
    ...((onDemandUsed !== undefined || prepaidBalance !== undefined) && {
      creditActivity: {
        ...(onDemandUsed !== undefined && { onDemandUsedUsd: onDemandUsed / 100 }),
        ...(prepaidBalance !== undefined && { prepaidBalanceUsd: prepaidBalance / 100 }),
      },
    }),
  };
}

const reply = z.object({
  id: z.number(),
  result: z.unknown().optional(),
  error: z.object({ code: z.number() }).optional(),
});

export async function readGrokUsage(process: UsageProcess): Promise<GrokUsage> {
  const request = (id: number, method: string, params: object) => ({
    jsonrpc: '2.0',
    id,
    method,
    params,
  });
  let usage: GrokUsage | undefined;
  const { end } = await readUsageMessages(
    process,
    ['agent', '--no-leader', 'stdio'],
    request(1, 'initialize', {
      protocolVersion: 1,
      clientCapabilities: {},
      clientInfo: { name: 'disnodo', version: '0.1.0' },
    }),
    (value, send) => {
      const parsed = reply.safeParse(value);
      if (!parsed.success) return false;
      const { id, result, error } = parsed.data;
      if (id === 1 && !error) {
        send(request(2, '_x.ai/billing', {}));
        return false;
      }
      if (id !== 1 && id !== 2) return false;
      if (!error) usage = parseGrokUsage(result);
      else if (error.code === -32601)
        usage = { quota: { kind: 'unavailable', reason: 'unsupported' } };
      else if (error.code === -32000) {
        usage = { quota: { kind: 'unavailable', reason: 'sign-in' } };
      }
      return true;
    },
  );
  return (
    usage ?? { quota: { kind: 'unavailable', reason: end === 'timeout' ? 'timed-out' : 'failed' } }
  );
}
