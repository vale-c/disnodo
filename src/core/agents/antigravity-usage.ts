import { z } from 'zod';
import type { AccountQuota, QuotaGroup, QuotaWindow } from '@shared/usage';
import { runUsageProcess, type UsageProcess } from './usage-process';

const label = z.string().trim().min(1).max(120);
const bucketShape = z.object({
  id: label,
  window: z.enum(['5h', 'weekly']),
  disabled: z.boolean().optional(),
  remaining_fraction: z.number().min(0).max(1).optional().catch(undefined),
  reset_time: z.iso.datetime({ offset: true }).optional().catch(undefined),
});
const groupShape = z.object({
  name: label.nullish().catch(undefined),
  buckets: z.array(z.unknown()).optional(),
});
const outputShape = z.object({
  status: z.literal('SUCCESS'),
  command: z.object({ name: z.literal('usage'), data: z.object({ groups: z.array(z.unknown()) }) }),
});

export function parseAntigravityQuota(value: unknown): AccountQuota {
  const parsed = outputShape.safeParse(value);
  if (!parsed.success) return { kind: 'unavailable', reason: 'failed' };

  const groups = parsed.data.command.data.groups.flatMap((raw, index): QuotaGroup[] => {
    const group = groupShape.safeParse(raw);
    if (!group.success) return [];
    const windows = new Map<string, QuotaWindow>();
    for (const rawBucket of group.data.buckets ?? []) {
      const bucket = bucketShape.safeParse(rawBucket);
      if (!bucket.success) continue;
      const { id, window, disabled, remaining_fraction: fraction, reset_time } = bucket.data;
      const key = JSON.stringify([id, window]);
      if (windows.has(key)) continue;
      const resetsAt = reset_time === undefined ? 0 : Date.parse(reset_time);
      const base = {
        id: key,
        name: window === 'weekly' ? 'Weekly' : '5h',
        ...(resetsAt > 0 && { resetsAt }),
      };
      if (disabled === true) windows.set(key, { ...base, kind: 'disabled' });
      else if (fraction === undefined) windows.set(key, { ...base, kind: 'unknown' });
      else windows.set(key, { ...base, kind: 'measured', remainingPercent: fraction * 100 });
    }
    if (windows.size === 0) return [];
    const name = group.data.name ?? 'Model quota';
    const ordered = [...windows.values()].sort((first, second) =>
      first.name.localeCompare(second.name),
    );
    return [{ id: JSON.stringify([name, index]), name, windows: ordered }];
  });
  return groups.length > 0
    ? { kind: 'available', groups }
    : { kind: 'unavailable', reason: 'no-quota' };
}

export async function readAntigravityQuota(process: UsageProcess): Promise<AccountQuota> {
  let stdout = '';
  const { end, stderr } = await runUsageProcess(
    { ...process, env: { ...process.env, AGY_CLI_DISABLE_AUTO_UPDATE: 'true' } },
    ['usage', '--json'],
    (chunk) => {
      stdout += chunk;
      return false;
    },
  );
  if (end === 'timeout') return { kind: 'unavailable', reason: 'timed-out' };
  if (typeof end === 'string') return { kind: 'unavailable', reason: 'failed' };
  if (end.code !== 0) {
    const output = `${stderr}\n${stdout}`;
    if (/Please sign in to view account usage/i.test(output)) {
      return { kind: 'unavailable', reason: 'sign-in' };
    }
    const reason = /unknown subcommand: usage|unexpected argument ["']usage["']/i.test(output)
      ? 'unsupported'
      : 'failed';
    return { kind: 'unavailable', reason };
  }
  try {
    return parseAntigravityQuota(JSON.parse(stdout));
  } catch {
    return { kind: 'unavailable', reason: 'failed' };
  }
}
