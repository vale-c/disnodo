import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { chords } from './keys';
import { typeInTerminal, waitForTerminal } from './ui';
import { launchWorkspace } from './workspace';

test('a follow-up queued while the agent works reaches it once, when it says it is ready', async () => {
  const launched = await launchWorkspace({}, { session: 'Claude Code' });
  const log = join(launched.shim.dir, 'delivered.log');
  const delivered = () => readFile(log, 'utf8').catch(() => '');
  try {
    const { window: page } = launched;

    // The agent works, and ends its turn a while later, as an agent does.
    await typeInTerminal(page, 'state=working');
    await typeInTerminal(page, 'after 2500 state=done');

    await page.keyboard.press(chords.followUp);
    const bar = page.getByRole('region', { name: 'Follow-ups for Claude Code' });
    const field = bar.getByRole('textbox', { name: 'Follow-up for Claude Code' });
    await expect(field).toBeFocused();
    // The fixture runs a line starting with `sh` and prints its output, so each arrival leaves a line.
    const message = `sh echo arrived >> ${log}`;
    await field.fill(message);
    await field.press('Enter');

    const queued = bar.getByRole('list', { name: 'Queued follow-ups' }).getByRole('listitem');
    await expect(queued).toHaveCount(1);
    await expect(queued).toContainText(message);
    await expect(bar.getByRole('status')).toHaveText('Sends when Claude Code finishes its turn.');
    // Not before the agent says it is ready.
    expect(await delivered()).toBe('');

    await expect.poll(delivered, { timeout: 10_000 }).toBe('arrived\n');
    await expect(queued).toHaveCount(0);
    // Exactly once: later renders and reports send nothing more.
    await typeInTerminal(page, 'state=idle');
    await page.waitForTimeout(1_500);
    expect(await delivered()).toBe('arrived\n');

    // What Disnodo sent comes back with Up.
    await field.focus();
    await field.press('ArrowUp');
    await expect(field).toHaveValue(message);
  } finally {
    await launched.close();
  }
});

test('a follow-up never reaches the shell an agent leaves when it quits', async () => {
  const launched = await launchWorkspace({}, { session: 'Claude Code' });
  const log = join(launched.shim.dir, 'leaked.log');
  try {
    const { window: page } = launched;
    // Its last word is that it is ready, then it quits and its terminal is a shell. Only the
    // terminal's side can tell: the window still reads the agent's last report.
    await typeInTerminal(page, 'state=done');
    await typeInTerminal(page, 'quit');
    await waitForTerminal(page, /bye/);

    await page.keyboard.press(chords.followUp);
    const bar = page.getByRole('region', { name: 'Follow-ups for Claude Code' });
    const field = bar.getByRole('textbox', { name: 'Follow-up for Claude Code' });
    await field.fill(`echo leaked >> ${log}`);
    await field.press('Enter');

    // It stays, says why, and the shell ran nothing.
    await expect(bar.getByRole('status')).toHaveText('The agent has ended, so nothing is sent.');
    await expect(
      bar.getByRole('list', { name: 'Queued follow-ups' }).getByRole('listitem'),
    ).toHaveCount(1);
    await page.waitForTimeout(1_000);
    expect(await readFile(log, 'utf8').catch(() => 'absent')).toBe('absent');
  } finally {
    await launched.close();
  }
});
