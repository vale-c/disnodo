import { basename } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { createAgentShim, statusAgentCommand } from './agent-shim';
import {
  terminalText,
  testShellEnv as shellEnv,
  typeInTerminal,
  waitForTerminal,
} from './terminal-helpers';
import { launchWorkspace, openTerminal, type LaunchedWorkspace } from './workspace';

// The fixture stands in for an agent CLI: it probes for the Program Status
// Protocol the way Claude Code does, then emits the reports it is told to.
const sessions = (page: Page) =>
  page.getByRole('list', { name: 'Fixture work sessions' }).getByRole('listitem');
const sessionRow = (page: Page) => sessions(page).first();
const newTerminalChord = process.platform === 'darwin' ? 'Meta+T' : 'Control+Shift+T';
const workspaceRow = (page: Page) =>
  page
    .getByRole('navigation')
    .getByRole('button', { name: /Fixture work/ })
    .first();
const needMarks = (page: Page) => workspaceRow(page).getByRole('img', { name: /approve|claim/ });

async function launchAgentSession(): Promise<LaunchedWorkspace> {
  const shim = await createAgentShim();
  try {
    const launched = await launchWorkspace(shim.env, { terminal: false });
    try {
      await openTerminal(launched.window, 'Claude Code');
    } catch (error) {
      await launched.close();
      throw error;
    }
    return {
      ...launched,
      async close() {
        try {
          await launched.close();
        } finally {
          await shim.remove();
        }
      },
    };
  } catch (error) {
    await shim.remove();
    throw error;
  }
}

test('an agent sees status support, and what it reports reaches the sidebar and outlives a reload', async () => {
  const launched = await launchAgentSession();
  try {
    const { window: page } = launched;
    const row = sessionRow(page);
    await waitForTerminal(page, /status protocol \w+/);
    expect(await terminalText(page)).toContain('status protocol supported');
    await expect(workspaceRow(page)).toHaveAttribute('data-needs', 'none');

    await typeInTerminal(page, 'state=blocked:kind=permission:app=fixture');
    await expect(row).toContainText('approve');
    await expect(workspaceRow(page)).toContainText('approve');
    await expect(workspaceRow(page)).toContainText('needs approval');
    await expect(workspaceRow(page)).toHaveAttribute('data-needs', 'blocked');
    await expect(needMarks(page)).toHaveAccessibleName('approve');

    await typeInTerminal(page, 'state=working:progress=40');
    await expect(row).toContainText('working 40%');
    await expect(workspaceRow(page)).toContainText('working 40%');
    await expect(workspaceRow(page)).toHaveAttribute('data-needs', 'none');

    await page.reload();
    await page.locator('[data-testid="terminal"] textarea').waitFor();
    await expect(row).toContainText('working 40%');
    await expect(workspaceRow(page)).toContainText('working 40%');

    // A finished turn is news while the developer looks elsewhere, and only until they look.
    await typeInTerminal(page, 'after 1500 state=done');
    await page.keyboard.press(newTerminalChord);
    await expect(sessions(page)).toHaveCount(2);
    await expect(row).toContainText('result');
    await expect(workspaceRow(page)).toContainText('result');
    await expect(workspaceRow(page)).toHaveAttribute('data-needs', 'ready');

    await row.click();
    await expect(workspaceRow(page)).toHaveAttribute('data-needs', 'none');
    await expect(row).not.toContainText('result');

    await page.reload();
    await page.locator('[data-testid="terminal"] textarea').first().waitFor();
    await expect(workspaceRow(page)).toHaveAttribute('data-needs', 'none');

    await typeInTerminal(page, 'quit');
    await waitForTerminal(page, /bye/);
  } finally {
    await launched.close();
  }
});

test('a report from a program the user typed is a claim and never blocks', async () => {
  const launched = await launchWorkspace(shellEnv);
  try {
    const { window: page } = launched;
    const row = sessionRow(page);
    await typeInTerminal(page, statusAgentCommand);
    await waitForTerminal(page, /status protocol \w+/);
    // Node runs the fixture.
    const reporter = basename(process.execPath).slice(0, 15);

    // Reported while another terminal is in front, since looking at a claim clears it.
    await typeInTerminal(page, 'after 1500 state=blocked:kind=permission:app=fixture');
    await page.keyboard.press(newTerminalChord);
    await expect(sessions(page)).toHaveCount(2);
    await expect(row).toContainText('claim');
    await expect(row).not.toContainText('needs approval');
    await expect(workspaceRow(page)).toContainText(`claim ${reporter} says "needs approval"`);
    await expect(workspaceRow(page)).toHaveAttribute('data-needs', 'claim');
    await expect(needMarks(page)).toHaveAccessibleName('claim');
    await expect(workspaceRow(page).getByRole('img', { name: /approve/ })).toHaveCount(0);
    await expect(
      page.locator('aside svg[data-state="attention"], aside svg[data-state="paused"]'),
    ).toHaveCount(0);
    const [session] = await page.evaluate(() => window.disnodo.terminal.list());
    expect(session?.programs.map(({ source, state }) => [source, state])).toEqual([
      ['unverified', 'blocked'],
    ]);

    // Closing the window asks to confirm while a job runs.
    await row.click();
    await expect(row).not.toContainText('claim');
    await typeInTerminal(page, 'quit');
    await waitForTerminal(page, /bye[\s\S]*\$/);
  } finally {
    await launched.close();
  }
});
