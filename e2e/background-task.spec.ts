import { expect, test, type Page } from '@playwright/test';
import { createAgentShim } from './agent-shim';
import { capture, useColorScheme } from './capture';
import { listSessions, rowOf, runFromPalette } from './sidebar-helpers';
import { killSessions, typeInTerminal, waitForTerminal } from './terminal-helpers';
import { launchWorkspace } from './workspace';

const newTaskChord = process.platform === 'darwin' ? 'Meta+N' : 'Control+Shift+N';
const backgroundChord = 'Alt+Enter';
const terminalFocus = (page: Page) =>
  page.locator('[data-testid="terminal"]:visible textarea:focus');

/** The agent the task asked for runs in the workspace named `name`. */
async function expectAgentRunning(page: Page, name: string): Promise<void> {
  await expect
    .poll(async () => {
      const workspaces = await page.evaluate(() => window.disnodo.workspaces.list());
      const id = workspaces.find((workspace) => workspace.name === name)?.id;
      return (await listSessions(page))
        .filter((session) => session.workspaceId === id)
        .map((session) => [session.agent, session.status.kind]);
    })
    .toEqual([['claude', 'running']]);
}

test('a task started in the background leaves the developer where they were', async () => {
  const shim = await createAgentShim();
  const launched = await launchWorkspace(shim.env);
  try {
    const { app, window: page } = launched;
    await typeInTerminal(page, 'echo before');
    await waitForTerminal(page, /before/);

    await page.keyboard.press(newTaskChord);
    const task = page.getByRole('textbox', { name: 'Task' });
    await expect(task).toBeFocused();
    await page.keyboard.type('Write the docs');
    // Start is the form's one action; starting in the background is a key and a command.
    await expect(page.getByRole('button', { name: /in background/ })).toHaveCount(0);
    await page.keyboard.press(backgroundChord);

    // Back in the terminal they had, keys and all, while the new row takes its place.
    await expect(page.getByRole('form', { name: 'New task' })).toBeHidden();
    await expect(terminalFocus(page)).toHaveCount(1);
    await expect(rowOf(page, 'Fixture work')).toHaveAttribute('aria-current', 'true');
    await expect(rowOf(page, 'Write the docs')).toBeVisible();
    await expectAgentRunning(page, 'Write the docs');
    const notice = page.getByRole('status').filter({ hasText: 'in the background' });
    await expect(notice).toHaveText(/Started Write the docs in the background\./);
    await expect(terminalFocus(page)).toHaveCount(1);
    await page.keyboard.type('echo still-here');
    await page.keyboard.press('Enter');
    await waitForTerminal(page, /still-here/);
    await expect(rowOf(page, 'Fixture work')).toHaveAttribute('aria-current', 'true');

    if (process.env['DISNODO_E2E_SHOTS']) {
      for (const theme of ['light', 'dark'] as const) {
        await useColorScheme(app, page, theme);
        await page.waitForTimeout(400);
        await capture(app, page, `${process.env['DISNODO_E2E_SHOTS']}/notice-${theme}.png`);
      }
    }

    // The notice is the way to it.
    await notice.getByRole('button', { name: 'Open' }).click();
    await expect(rowOf(page, 'Write the docs')).toHaveAttribute('aria-current', 'true');
    await waitForTerminal(page, /status protocol supported/);

    // The palette offers the same, by the same name.
    await page.keyboard.press(newTaskChord);
    await expect(task).toBeFocused();
    await page.keyboard.type('Review the API');
    if (process.env['DISNODO_E2E_SHOTS']) {
      for (const theme of ['light', 'dark'] as const) {
        await useColorScheme(app, page, theme);
        await page.waitForTimeout(400);
        await capture(app, page, `${process.env['DISNODO_E2E_SHOTS']}/form-${theme}.png`);
      }
    }
    await runFromPalette(page, 'Start in background', /Start in background/);
    await expect(page.getByRole('form', { name: 'New task' })).toBeHidden();
    await expect(rowOf(page, 'Write the docs')).toHaveAttribute('aria-current', 'true');
    await expect(terminalFocus(page)).toHaveCount(1);
    await expectAgentRunning(page, 'Review the API');
  } finally {
    await killSessions(launched.window);
    await launched.close();
    await shim.remove();
  }
});
