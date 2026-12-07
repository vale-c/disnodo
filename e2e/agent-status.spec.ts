import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  terminalText,
  testShellEnv as shellEnv,
  typeInTerminal,
  waitForTerminal,
} from './terminal-helpers';
import { launchWorkspace, openTerminal, type LaunchedWorkspace } from './workspace';

// The fixture stands in for an agent CLI: it probes for the Program Status
// Protocol the way Claude Code does, then emits the reports it is told to.
const fixture = join(process.cwd(), 'e2e/fixtures/status-agent.mjs');
const agent = `'${process.execPath}' '${fixture}'`;
const sessionRow = (page: Page) =>
  page.getByRole('list', { name: 'Fixture work sessions' }).getByRole('listitem').first();
const workspaceRow = (page: Page) =>
  page
    .getByRole('navigation')
    .getByRole('button', { name: /Fixture work/ })
    .first();
const needMarks = (page: Page) => workspaceRow(page).getByRole('img', { name: /approve|claim/ });

/**
 * Starts the workspace's session the way the user does, with Claude Code from
 * the start view. A `claude` the login shell finds stands in for the real one
 * by running the fixture. Only a session started this way has an agent whose
 * reports Disnodo can vouch for.
 */
async function launchAgentSession(): Promise<LaunchedWorkspace> {
  const bin = await mkdtemp(join(tmpdir(), 'disnodo-bin-'));
  const script = async (file: string, body: string) => {
    await writeFile(join(bin, file), `#!/bin/sh\n${body}\n`);
    await chmod(join(bin, file), 0o755);
  };
  await script('claude', `exec '${process.execPath}' '${fixture}'`);
  // The app starts without bin on PATH; only its login shell adds it.
  await script('login-shell', `PATH='${bin}':"$PATH"; export PATH\nexec '${shellEnv.SHELL}' "$@"`);
  try {
    const launched = await launchWorkspace(
      { ...shellEnv, SHELL: join(bin, 'login-shell') },
      { terminal: false },
    );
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
          await rm(bin, { recursive: true, force: true });
        }
      },
    };
  } catch (error) {
    await rm(bin, { recursive: true, force: true });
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
    // Nothing is reported yet, so the workspace has no need and no mark.
    await expect(workspaceRow(page)).toHaveAttribute('data-needs', 'none');

    await typeInTerminal(page, 'state=blocked:kind=permission:app=fixture');
    await expect(row).toContainText('approve');
    // The workspace states the request in a word, whatever its environment does.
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

    await typeInTerminal(page, 'state=done');
    await expect(row).toContainText('result');
    await expect(workspaceRow(page)).toContainText('result');
    await expect(workspaceRow(page)).toHaveAttribute('data-needs', 'ready');

    // A done record outlives the program that reported it.
    await typeInTerminal(page, 'quit');
    await waitForTerminal(page, /bye[\s\S]*\$/);
    await expect(row).toContainText('result');
    await expect(workspaceRow(page)).toHaveAttribute('data-needs', 'ready');
  } finally {
    await launched.close();
  }
});

test('an agent killed mid-turn stops looking busy and says it stopped once the shell is back', async () => {
  const launched = await launchAgentSession();
  try {
    const { window: page } = launched;
    const row = sessionRow(page);
    await waitForTerminal(page, /status protocol \w+/);
    await typeInTerminal(page, 'state=working');
    await expect(row).toContainText('working');
    await expect(workspaceRow(page)).toContainText('working');

    await typeInTerminal(page, 'crash');
    await expect(row).not.toContainText('working');
    await expect(row).toContainText('stopped');
    await expect(workspaceRow(page)).toContainText('stopped');
    await expect(workspaceRow(page)).toContainText('ended mid-turn, no report');
    await expect(workspaceRow(page)).toHaveAttribute('data-needs', 'ready');
    const [session] = await page.evaluate(() => window.disnodo.terminal.list());
    expect(session?.status.kind).toBe('running');
    expect(session?.programs).toEqual([]);
    expect(session?.endedDuring).toBe('working');
  } finally {
    await launched.close();
  }
});

test('a report from a program the user typed is a claim and never blocks', async () => {
  const launched = await launchWorkspace(shellEnv);
  try {
    const { window: page } = launched;
    const row = sessionRow(page);
    await typeInTerminal(page, agent);
    await waitForTerminal(page, /status protocol \w+/);
    // The reporter is the job that had the terminal: Node, which runs the fixture.
    const reporter = basename(process.execPath).slice(0, 15);

    await typeInTerminal(page, 'state=blocked:kind=permission:app=fixture');
    await expect(row).toContainText('claim');
    await expect(row).not.toContainText('needs approval');
    await expect(workspaceRow(page)).toContainText(`claim ${reporter} says "needs approval"`);
    await expect(workspaceRow(page)).toHaveAttribute('data-needs', 'claim');
    await expect(needMarks(page)).toHaveAccessibleName('claim');
    await expect(workspaceRow(page).getByRole('img', { name: /approve/ })).toHaveCount(0);
    // No blocked glyph anywhere: not on the workspace row and not on the session row.
    await expect(
      page.locator('aside svg[data-state="attention"], aside svg[data-state="paused"]'),
    ).toHaveCount(0);
    const [session] = await page.evaluate(() => window.disnodo.terminal.list());
    expect(session?.programs.map(({ source, state }) => [source, state])).toEqual([
      ['unverified', 'blocked'],
    ]);

    // Leave no job running, or closing the window asks to confirm.
    await typeInTerminal(page, 'quit');
    await waitForTerminal(page, /bye[\s\S]*\$/);
  } finally {
    await launched.close();
  }
});
