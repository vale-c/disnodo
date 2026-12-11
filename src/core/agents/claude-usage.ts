import { z } from 'zod';
import type { AccountQuota, QuotaGroup, QuotaWindow } from '@shared/usage';
import { readUsageMessages, type UsageProcess } from './usage-process';

const percentage = z.number().min(0).max(100).nullish().catch(undefined);
const resetTime = z.iso.datetime({ offset: true }).nullish().catch(undefined);
const usageWindow = z.object({
  utilization: percentage,
  utilization_precise: percentage,
  resets_at: resetTime,
});
const modelWindow = usageWindow.extend({ display_name: z.string().trim().min(1).max(120) });
const usageResponse = z.object({
  rate_limits_available: z.boolean(),
  rate_limits: z
    .object({
      five_hour: usageWindow.nullish().catch(undefined),
      seven_day: usageWindow.nullish().catch(undefined),
      seven_day_opus: usageWindow.nullish().catch(undefined),
      seven_day_sonnet: usageWindow.nullish().catch(undefined),
      model_scoped: z.array(z.unknown()).nullish().catch(undefined),
    })
    .nullish(),
});

function windowOf(id: string, name: string, value: z.output<typeof usageWindow>): QuotaWindow {
  const resetsAt = value.resets_at ? Date.parse(value.resets_at) : undefined;
  const base = { id, name, ...(resetsAt !== undefined && { resetsAt }) };
  if (typeof value.utilization !== 'number') return { ...base, kind: 'unknown' };
  const precise = value.utilization_precise;
  const used =
    value.utilization < 100 && typeof precise === 'number' && precise < 100
      ? precise
      : value.utilization;
  return { ...base, kind: 'measured', remainingPercent: 100 - used };
}

export function parseClaudeQuota(value: unknown): AccountQuota {
  const parsed = usageResponse.safeParse(value);
  if (!parsed.success) return { kind: 'unavailable', reason: 'failed' };
  const limits = parsed.data.rate_limits;
  if (!parsed.data.rate_limits_available || !limits) {
    return { kind: 'unavailable', reason: 'no-quota' };
  }

  const account: QuotaWindow[] = [];
  if (limits.five_hour) account.push(windowOf('five_hour', '5h', limits.five_hour));
  if (limits.seven_day) account.push(windowOf('seven_day', 'Weekly', limits.seven_day));
  const models = new Map<string, QuotaGroup>();
  const addModel = (name: string, window: z.output<typeof usageWindow>) => {
    const id = name.toLowerCase();
    if (!models.has(id)) models.set(id, { id, name, windows: [windowOf(id, 'Weekly', window)] });
  };
  for (const raw of limits.model_scoped ?? []) {
    const model = modelWindow.safeParse(raw);
    if (model.success) addModel(model.data.display_name, model.data);
  }
  if (limits.seven_day_opus) addModel('Opus', limits.seven_day_opus);
  if (limits.seven_day_sonnet) addModel('Sonnet', limits.seven_day_sonnet);
  const groups = [
    ...(account.length > 0 ? [{ id: 'claude', name: 'Included quota', windows: account }] : []),
    ...models.values(),
  ];
  return groups.length > 0
    ? { kind: 'available', groups }
    : { kind: 'unavailable', reason: 'no-quota' };
}

const controlResponse = z.object({
  type: z.literal('control_response'),
  response: z.object({
    request_id: z.string(),
    subtype: z.enum(['success', 'error']),
    response: z.unknown().optional(),
    error: z.string().optional(),
  }),
});

export async function readClaudeQuota(process: UsageProcess): Promise<AccountQuota> {
  const request = (id: string, body: object) => ({
    type: 'control_request',
    request_id: id,
    request: body,
  });
  let quota: AccountQuota | undefined;
  const { end } = await readUsageMessages(
    { ...process, env: { ...process.env, ENABLE_CLAUDEAI_MCP_SERVERS: 'false' } },
    [
      '--print',
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--verbose',
      '--no-session-persistence',
      '--setting-sources',
      '',
      '--strict-mcp-config',
      '--tools',
      '',
      '--settings',
      '{"disableAllHooks":true}',
    ],
    request('initialize', { subtype: 'initialize' }),
    (message, send) => {
      const parsed = controlResponse.safeParse(message);
      if (!parsed.success) return false;
      const response = parsed.data.response;
      if (response.request_id === 'initialize') {
        if (response.subtype === 'error') return true;
        send(request('usage', { subtype: 'get_usage', skip_behaviors: true }));
      }
      if (response.request_id !== 'usage') return false;
      if (response.subtype === 'success') quota = parseClaudeQuota(response.response);
      else if (/unsupported|unknown (?:control request|subtype)/i.test(response.error ?? '')) {
        quota = { kind: 'unavailable', reason: 'unsupported' };
      }
      return true;
    },
  );
  return quota ?? { kind: 'unavailable', reason: end === 'timeout' ? 'timed-out' : 'failed' };
}
