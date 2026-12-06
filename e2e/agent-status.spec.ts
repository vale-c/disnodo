import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  terminalText,
  testShellEnv as shellEnv,
  typeInTerminal,
  waitForTerminal,
} from './terminal-helpers';
import { launchWorkspace } from './workspace';

// The fixture stands in for an agent CLI: it probes for the Program Status
// Protocol the way Claude Code does, then emits the reports it is told to.
const agent = `'${process.execPath}' '${join(process.cwd(), 'e2e/fixtures/status-agent.mjs')}'`;
const sessionRow = (page: Page) =>
  page.getByRole('list', { name: 'Fixture work sessions' }).getByRole('listitem').first();
const workspaceRow = (page: Page) =>
  page
    .getByRole('navigation')
    .getByRole('button', { name: /Fixture work/ })
    .first();

test('an agent sees status support, and what it reports reaches the sidebar and outlives a reload', async () => {
  const launched = await launchWorkspace(shellEnv);
  try {
    const { window: page } = launched;
    const row = sessionRow(page);
    await typeInTerminal(page, agent);
    await waitForTerminal(page, /status protocol \w+/);
    expect(await terminalText(page)).toContain('status protocol supported');

    await typeInTerminal(page, 'state=blocked:kind=permission:app=fixture');
    await expect(row).toContainText('needs approval');
    // The workspace says it needs the user, ahead of its environment.
    await expect(workspaceRow(page)).toContainText('needs input');
    await typeInTerminal(page, 'state=working:progress=40');
    await expect(row).toContainText('working 40%');

    await page.reload();
    await page.locator('[data-testid="terminal"] textarea').waitFor();
    await expect(row).toContainText('working 40%');

    await typeInTerminal(page, 'state=done');
    await expect(row).toContainText('turn ended');

    // A done record outlives the program that reported it.
    await typeInTerminal(page, 'quit');
    await waitForTerminal(page, /bye[\s\S]*\$/);
    await expect(row).toContainText('turn ended');
  } finally {
    await launched.close();
  }
});

test('an agent killed mid-turn stops looking busy once the shell is back', async () => {
  const launched = await launchWorkspace(shellEnv);
  try {
    const { window: page } = launched;
    const row = sessionRow(page);
    await typeInTerminal(page, agent);
    await waitForTerminal(page, /status protocol \w+/);
    await typeInTerminal(page, 'state=working');
    await expect(row).toContainText('working');

    await typeInTerminal(page, 'crash');
    await expect(row).not.toContainText('working');
    const [session] = await page.evaluate(() => window.disnodo.terminal.list());
    expect(session?.status.kind).toBe('running');
    expect(session?.programs).toEqual([]);
  } finally {
    await launched.close();
  }
});
