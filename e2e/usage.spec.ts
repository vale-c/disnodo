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
  const launched = await launchWorkspace({}, { agents: { commands: { codex, agy } } });
  const { window } = launched;
  try {
    const button = window.getByRole('button', { name: 'Usage', exact: true });
    await button.click();
    const dialog = window.getByRole('dialog', { name: 'Usage' });
    const codexRow = dialog.getByRole('region', { name: 'Codex' });
    await expect(codexRow.getByText('8% left')).toHaveCount(1);
    await expect(codexRow.getByText('63% left')).toBeVisible();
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

    const tokens = codexRow.getByText('Account token activity and source');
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
