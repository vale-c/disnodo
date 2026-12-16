import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { chords } from './keys';
import { launchWorkspace } from './workspace';

const reset = Math.floor(Date.now() / 1000) + 3600;

function nodeShim(source: string): string {
  return `exec '${process.execPath}' -e '${source.replaceAll("'", "'\\''")}' -- "$@"`;
}

const codex = nodeShim(`
  if (process.argv.includes('--version')) {
    console.log('codex-cli 0.177.1');
    process.exit();
  }
  require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
    const { id, method } = JSON.parse(line);
    if (method === 'initialized') return;
    const quota = {
      limitId: 'codex',
      spendControlReached: true,
      rateLimitReachedType: null,
      primary: { usedPercent: 92, windowDurationMins: 300, resetsAt: ${reset} },
      secondary: { usedPercent: 37, windowDurationMins: 10080, resetsAt: ${reset + 172800} },
    };
    const result = {
      initialize: {},
      'account/rateLimits/read': { ordinaryUsageAllowed: true, rateLimits: quota, rateLimitsByLimitId: { codex: quota } },
      'account/usage/read': { summary: { lifetimeTokens: 14900532 }, dailyUsageBuckets: [{ startDate: '2026-12-10', tokens: 229051 }] },
    }[method];
    console.log(JSON.stringify({ id, result }));
  });
`);

const claude = nodeShim(`
  require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
    const { request_id, request } = JSON.parse(line);
    if (!request || !['initialize', 'get_usage'].includes(request.subtype)) process.exit(1);
    const response = request.subtype === 'initialize' ? {} : {
      rate_limits_available: true,
      rate_limits: {
        five_hour: { utilization: 20, resets_at: null },
        seven_day: { utilization: 99, utilization_precise: 99.6, resets_at: new Date(${reset} * 1000).toISOString() },
        model_scoped: [
          { display_name: 'Fable', utilization: 100, utilization_precise: 99.9, resets_at: new Date(${reset} * 1000).toISOString() }
        ]
      }
    };
    console.log(JSON.stringify({ type: 'control_response', response: { request_id, subtype: 'success', response } }));
  });
`);

const grok = nodeShim(`
  require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
    const { id, method } = JSON.parse(line);
    if (!['initialize', '_x.ai/billing'].includes(method)) process.exit(1);
    const result = method === 'initialize' ? { protocolVersion: 1 } : {
      config: {
        currentPeriod: { type: 'USAGE_PERIOD_TYPE_WEEKLY', end: new Date(${reset} * 1000).toISOString() },
        monthlyLimit: { val: 5000 },
        used: { val: 500 },
        onDemandUsed: { val: 0 },
        prepaidBalance: { val: 1000 }
      }
    };
    console.log(JSON.stringify({ id, result }));
  });
`);

const agy = nodeShim(`
  if (process.argv.includes('--version')) {
    console.log('1.5.29');
    process.exit();
  }
  const time = (seconds) => new Date(seconds * 1000).toISOString();
  const buckets = [
    { id: 'gemini-5h', window: '5h', remaining_fraction: 0.98, disabled: true },
    { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0, reset_time: time(${reset + 345600}) },
  ];
  console.log(JSON.stringify({ status: 'SUCCESS', command: { name: 'usage', data: { groups: [
    { name: 'Gemini', buckets },
    { name: 'Claude and GPT models', buckets: [{ id: '3p-weekly', window: 'weekly', remaining_amount: 0 }] },
  ] } } }));
`);

test('compares account quota without treating tokens or disabled windows as allowance', async () => {
  const launched = await launchWorkspace(
    {},
    { agents: { commands: { codex, claude, agy, grok } } },
  );
  const { window } = launched;
  try {
    const button = window.getByRole('button', { name: 'Usage', exact: true });
    await button.click();
    const dialog = window.getByRole('dialog', { name: 'Usage' });
    const codexRow = dialog.getByRole('region', { name: 'Codex' });
    await expect(codexRow.getByText('8% left')).toHaveCount(1);
    await expect(codexRow.getByText('63% left')).toBeVisible();
    await expect(codexRow.getByText('Blocked', { exact: true })).toHaveCount(0);
    const exact = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    await expect(codexRow.getByText(/Resets in/).first()).toHaveAttribute(
      'title',
      exact.format(reset * 1000),
    );
    const google = dialog.getByRole('region', { name: 'Antigravity' });
    await expect(google.getByText('Disabled', { exact: true })).toBeVisible();
    await expect(google.getByText('0% left', { exact: true })).toBeVisible();
    await expect(google.getByText('98% left')).toHaveCount(0);
    await expect(google.getByText('Unavailable', { exact: true })).toBeVisible();

    const claudeRow = dialog.getByRole('region', { name: 'Claude Code' });
    await expect(claudeRow.getByText('80% left', { exact: true })).toBeVisible();
    await expect(claudeRow.getByText(/0[.,]4% left/)).toBeVisible();
    await expect(claudeRow.getByText('Fable Weekly', { exact: true })).toBeVisible();
    await expect(claudeRow.getByText('0% left', { exact: true })).toBeVisible();

    const grokRow = dialog.getByRole('region', { name: 'Grok Build' });
    await expect(grokRow.getByText('Unavailable', { exact: true })).toBeVisible();
    await expect(grokRow.getByText(/Resets in/)).toBeVisible();
    await expect(grokRow.getByText('90% left')).toHaveCount(0);
    await expect(grokRow.getByText('On demand', { exact: true })).toBeVisible();
    await expect(grokRow.getByText('Prepaid', { exact: true })).toBeVisible();

    const tokens = codexRow.getByRole('button', { name: /tokens$/ });
    const lifetime = codexRow.getByText('Lifetime tokens', { exact: true });
    await expect(lifetime).toBeHidden();
    await tokens.click();
    await expect(lifetime).toBeVisible();
    await expect(codexRow.getByText(/14\D900\D532/)).toBeVisible();
    await expect(codexRow.getByText(/229\D051/)).toBeVisible();

    await window.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(button).toBeFocused();
    await window.keyboard.press(chords.palette);
    await window.getByRole('combobox').fill('Usage');
    await window.keyboard.press('Enter');
    await expect(dialog).toBeVisible();
    await expect(codexRow.getByText('8% left')).toBeVisible();
    await dialog.getByRole('button', { name: 'Refresh usage' }).click();
    await expect(dialog.getByRole('status')).toContainText('Checked');
    await expect(codexRow.getByText('8% left')).toBeVisible();
  } finally {
    await launched.close();
  }
});

test('fills in each agent as it answers and keeps the numbers through a reopen and a failed refresh', async () => {
  const switches = await mkdtemp(join(tmpdir(), 'disnodo-usage-'));
  const turnOn = (name: string) => writeFile(join(switches, name), '');
  const turnOff = (name: string) => rm(join(switches, name));
  const switched = (name: string, body: string) =>
    `while [ -e '${switches}/${name}.hold' ]; do sleep 0.05; done
[ -e '${switches}/${name}.fail' ] && exit 1
${body}`;
  await turnOn('claude.hold');
  const launched = await launchWorkspace(
    {},
    {
      agents: {
        commands: {
          codex: switched('codex', codex),
          claude: switched('claude', claude),
          agy,
          grok,
        },
      },
    },
  );
  const { window } = launched;
  try {
    const button = window.getByRole('button', { name: 'Usage', exact: true });
    const dialog = window.getByRole('dialog', { name: 'Usage' });
    const region = (name: string) => dialog.getByRole('region', { name });
    const tops = () =>
      Promise.all(
        ['Codex', 'Claude Code', 'Grok Build', 'Antigravity'].map(
          async (name) => (await region(name).boundingBox())?.y,
        ),
      );

    await button.click();
    await expect(region('Codex').getByText('63% left')).toBeVisible();
    await expect(region('Claude Code')).toHaveAttribute('aria-busy', 'true');
    await expect(dialog.getByRole('status')).toHaveText('Checking…');
    const loading = await tops();
    await turnOff('claude.hold');
    await expect(region('Claude Code').getByText('80% left')).toBeVisible();
    await expect(dialog.getByRole('status')).toContainText('Checked');
    expect(await tops()).toEqual(loading);

    await window.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await turnOn('codex.hold');
    await button.click();
    await expect(dialog).toBeVisible();
    expect(await region('Codex').getByText('63% left').isVisible()).toBe(true);
    await expect(dialog.getByRole('status')).toContainText('Checked');

    await turnOn('claude.fail');
    await dialog.getByRole('button', { name: 'Refresh usage' }).click();
    await expect(region('Claude Code').getByText(/^Refresh failed, from/)).toBeVisible();
    await expect(region('Claude Code').getByText('80% left')).toBeVisible();
    await expect(region('Codex')).toHaveAttribute('aria-busy', 'true');
    await expect(region('Codex').getByText('63% left')).toBeVisible();
    expect(await tops()).toEqual(loading);

    await turnOff('codex.hold');
    await turnOff('claude.fail');
    await expect(region('Codex')).toHaveAttribute('aria-busy', 'false');
    await dialog.getByRole('button', { name: 'Refresh usage' }).click();
    await expect(region('Claude Code').getByText(/^Refresh failed/)).toBeHidden();
    await expect(region('Claude Code').getByText('80% left')).toBeVisible();
  } finally {
    await launched.close();
    await rm(switches, { recursive: true, force: true });
  }
});
