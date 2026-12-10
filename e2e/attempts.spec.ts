import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { chords } from './keys';
import { listSessions, rowOf, typeInTerminal, waitForTerminal } from './ui';
import { choose, launchWorkspace } from './workspace';

const workspaceNamed = async (page: Page, name: string) => {
  const workspaces = await page.evaluate(() => window.disnodo.workspaces.list());
  const found = workspaces.find((workspace) => workspace.name === name);
  if (!found) throw new Error(`No workspace named ${name}`);
  return found;
};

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
  const launched = await launchWorkspace();
  try {
    const { window: page } = launched;
    await page.keyboard.press(chords.newTask);
    await expect(page.getByRole('textbox', { name: 'Task' })).toBeFocused();
    await page.keyboard.type('Fix the login form');
    await choose(page, 'Agent', 'Claude Code');
    await page.getByRole('button', { name: 'Add an agent' }).click();
    await choose(page, 'Agent 2', 'Codex');
    await expect(page.getByRole('textbox', { name: 'Task' })).toBeFocused();
    const form = page.getByRole('form', { name: 'New task' });
    await expect(form).toContainText('fix-the-login-form-claude-code, fix-the-login-form-codex');
    await page.keyboard.press('Enter');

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
    await expect(rowOf(page, second)).toHaveAttribute('aria-current', 'true');
    await notice.getByRole('button', { name: 'Restore workspace' }).click();
    await expect.poll(async () => (await workspaceNamed(page, first)).archived).toBe(false);
  } finally {
    await launched.close();
  }
});

test('a task starts on a branch picked or named in the picker, never on one switched silently', async () => {
  const launched = await launchWorkspace();
  try {
    const { window: page, repo } = launched;
    execFileSync('git', ['branch', 'release/1.4'], { cwd: repo.root });
    const where = page.getByRole('button', { name: /^Where it starts/ });
    const branch = page.getByRole('combobox', { name: 'Branch' });
    const task = page.getByRole('textbox', { name: 'Task' });

    await page.keyboard.press(chords.newTask);
    await page.keyboard.type('Ship the release notes');
    await choose(page, 'Agent', 'Claude Code');
    await expect(where).toHaveText(/^New branch from main/);
    await where.focus();
    await page.keyboard.press('Enter');
    await expect(branch).toBeFocused();
    await page.keyboard.type('release/1.4');
    const options = page.getByRole('option');
    await expect(options.first()).toContainText('release/1.4');
    await expect(options.first()).toContainText('Check out');
    await expect(options.filter({ hasText: 'New branch release/1.4' })).toHaveCount(0);
    // Escape changes nothing and gives the keyboard back to the control.
    await page.keyboard.press('Escape');
    await expect(where).toBeFocused();
    await expect(where).toHaveText(/^New branch from main/);

    await page.keyboard.press('Enter');
    await page.keyboard.type('release/1.4');
    await page.keyboard.press('Enter');
    await expect(where).toHaveText(/^Check out release\/1\.4/);
    await expect(task).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(rowOf(page, 'Ship the release notes')).toHaveAttribute('aria-current', 'true');
    expect(await workspaceNamed(page, 'Ship the release notes')).toMatchObject({
      branch: 'release/1.4',
    });

    await page.keyboard.press(chords.newTask);
    await page.keyboard.type('Polish the notes');
    await where.click();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.type('Notes polish');
    await page.keyboard.press('Tab');
    await page.keyboard.type('Docs/Notes Polish');
    // What Git needs changed shows before anything is made.
    await expect(options.first()).toContainText('New branch Docs/Notes-Polish');
    await page.keyboard.press('Enter');
    await expect(where).toHaveText(/^Notes polish·new branch Docs\/Notes-Polish from main/);
    await task.press('Enter');
    await expect(rowOf(page, 'Notes polish')).toHaveAttribute('aria-current', 'true');
    expect(await workspaceNamed(page, 'Notes polish')).toMatchObject({
      branch: 'Docs/Notes-Polish',
    });
  } finally {
    await launched.close();
  }
});
