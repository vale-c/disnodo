import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { createAgentShim } from './agent-shim';
import { killSessions, typeInTerminal, waitForTerminal } from './terminal-helpers';
import { launchWorkspace, openTerminal, type LaunchedWorkspace } from './workspace';

const followUpChord = process.platform === 'darwin' ? 'Meta+Enter' : 'Control+Shift+Enter';

test('a follow-up queued while the agent works reaches it once, when it says it is ready', async () => {
  const shim = await createAgentShim();
  const scratch = await mkdtemp(join(tmpdir(), 'disnodo-follow-up-'));
  const log = join(scratch, 'delivered.log');
  const delivered = () => readFile(log, 'utf8').catch(() => '');
  let launched: LaunchedWorkspace | undefined;
  try {
    launched = await launchWorkspace(shim.env, { terminal: false });
    const { window: page } = launched;
    await openTerminal(page, 'Claude Code');
    await waitForTerminal(page, /status protocol supported/);

    // The agent works, and ends its turn a while later, as an agent does.
    await typeInTerminal(page, 'state=working');
    await typeInTerminal(page, 'after 2500 state=done');

    await page.keyboard.press(followUpChord);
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
    await killSessions(launched?.window);
    await launched?.close();
    await shim.remove();
    await rm(scratch, { recursive: true, force: true });
  }
});

test('a follow-up never reaches the shell an agent leaves when it quits', async () => {
  const shim = await createAgentShim();
  const scratch = await mkdtemp(join(tmpdir(), 'disnodo-follow-up-'));
  const log = join(scratch, 'leaked.log');
  let launched: LaunchedWorkspace | undefined;
  try {
    launched = await launchWorkspace(shim.env, { terminal: false });
    const { window: page } = launched;
    await openTerminal(page, 'Claude Code');
    await waitForTerminal(page, /status protocol supported/);
    // Its last word is that it is ready, then it quits and its terminal is a shell. Only the
    // terminal's side can tell: the window still reads the agent's last report.
    await typeInTerminal(page, 'state=done');
    await typeInTerminal(page, 'quit');
    await waitForTerminal(page, /bye/);

    await page.keyboard.press(followUpChord);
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
    await killSessions(launched?.window);
    await launched?.close();
    await shim.remove();
    await rm(scratch, { recursive: true, force: true });
  }
});
