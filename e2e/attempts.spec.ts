import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { createAgentShim } from './agent-shim';
import { capture, useColorScheme } from './capture';
import { listSessions, rowOf } from './sidebar-helpers';
import { killSessions, typeInTerminal, waitForTerminal } from './terminal-helpers';
import { launchWorkspace } from './workspace';

const newTaskChord = process.platform === 'darwin' ? 'Meta+N' : 'Control+Shift+N';

const workspaceNamed = async (page: Page, name: string) => {
  const workspaces = await page.evaluate(() => window.disnodo.workspaces.list());
  const found = workspaces.find((workspace) => workspace.name === name);
  if (!found) throw new Error(`No workspace named ${name}`);
  return found;
};

/** The agent runs in the workspace named `name`, started on the prompt. */
async function expectAgentOnPrompt(page: Page, name: string, agent: string): Promise<void> {
  await expect
    .poll(async () => {
      const { id } = await workspaceNamed(page, name);
      return (await listSessions(page))
        .filter((session) => session.workspaceId === id)
        .map((session) => [session.agent, session.status.kind]);
    })
    .toEqual([[agent, 'running']]);
  await rowOf(page, name).click();
  await waitForTerminal(page, /status protocol supported/);
  await typeInTerminal(page, 'args');
  await waitForTerminal(page, /Fix the login form/);
}

test('one prompt starts several agents, and keeping one archives the others', async () => {
  const shim = await createAgentShim();
  const scratch = await mkdtemp(join(tmpdir(), 'disnodo-attempts-'));
  const launched = await launchWorkspace({
    ...shim.env,
    CODEX_HOME: join(scratch, 'codex-home'),
    CODEX_ARGS_LOG: join(scratch, 'args.jsonl'),
  });
  const shots = process.env['DISNODO_E2E_SHOTS'];
  try {
    const { app, window: page } = launched;
    await page.keyboard.press(newTaskChord);
    await expect(page.getByRole('textbox', { name: 'Task' })).toBeFocused();
    await page.keyboard.type('Fix the login form');
    await page.getByRole('combobox', { name: 'Agent', exact: true }).selectOption('claude');
    await page.getByRole('button', { name: 'Add an agent' }).click();
    await page.getByRole('combobox', { name: 'Agent 2' }).selectOption('codex');
    // The second agent's choice gives the keyboard back to the task, so Enter starts.
    await expect(page.getByRole('textbox', { name: 'Task' })).toBeFocused();
    const form = page.getByRole('form', { name: 'New task' });
    await expect(form).toContainText('fix-the-login-form-claude-code, fix-the-login-form-codex');
    if (shots) {
      for (const theme of ['light', 'dark'] as const) {
        await useColorScheme(app, page, theme);
        await page.waitForTimeout(400);
        await capture(app, page, `${shots}/form-${theme}.png`);
      }
    }
    await page.keyboard.press('Enter');

    // The first attempt is the one shown; the other sits right after it.
    const first = 'Fix the login form · Claude Code';
    const second = 'Fix the login form · Codex';
    await expect(rowOf(page, first)).toHaveAttribute('aria-current', 'true');
    await expect(rowOf(page, second)).toBeVisible();
    const names = (await page.evaluate(() => window.disnodo.workspaces.list())).map(
      (workspace) => workspace.name,
    );
    expect(names.slice(-2)).toEqual([first, second]);
    await expect(page.getByRole('status')).toContainText('Started 2 attempts at the task.');
    await expectAgentOnPrompt(page, second, 'codex');
    await expectAgentOnPrompt(page, first, 'claude');
    if (shots) {
      for (const theme of ['light', 'dark'] as const) {
        await useColorScheme(app, page, theme);
        await page.waitForTimeout(400);
        await capture(app, page, `${shots}/sidebar-${theme}.png`);
      }
    }

    // Keep the Codex attempt: the Claude one is archived with its files, and Restore brings it back.
    const other = await workspaceNamed(page, first);
    await rowOf(page, second).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Keep this attempt' }).click();
    const notice = page.getByRole('status').filter({ hasText: 'Kept' });
    await expect(notice).toHaveText(
      new RegExp(`Kept ${second}\\. Archived ${first}, with every file\\.`),
    );
    await expect.poll(async () => (await workspaceNamed(page, first)).archived).toBe(true);
    expect((await workspaceNamed(page, second)).archived).toBe(false);
    expect((await workspaceNamed(page, 'Fixture work')).archived).toBe(false);
    expect(existsSync(other.path)).toBe(true);
    // The kept attempt is on screen, since the one shown was archived.
    await expect(rowOf(page, second)).toHaveAttribute('aria-current', 'true');
    await notice.getByRole('button', { name: 'Restore workspace' }).click();
    await expect.poll(async () => (await workspaceNamed(page, first)).archived).toBe(false);
  } finally {
    await killSessions(launched.window);
    await launched.close();
    await shim.remove();
    await rm(scratch, { recursive: true, force: true });
  }
});
