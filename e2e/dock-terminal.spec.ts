import { expect, test } from '@playwright/test';
import { killSessions, terminalText, testShellEnv, typeInTerminal } from './terminal-helpers';
import { launchWorkspace } from './workspace';

test('the dock keeps a shell of its own beside the centre terminal, without taking the keyboard', async () => {
  const launched = await launchWorkspace(testShellEnv);
  const { window: page } = launched;
  const dock = page.getByRole('region', { name: 'Workspace panel' });
  const dockScreen = dock.locator('[data-testid="terminal"]');
  const centre = page.getByRole('region', { name: 'Terminal' });
  const sessions = page.getByRole('list', { name: 'Fixture work sessions' }).getByRole('listitem');
  try {
    await typeInTerminal(page, 'echo centre-mark');
    await expect.poll(() => terminalText(page)).toContain('centre-mark');

    // Opening the tab starts one shell; the keyboard stays where the developer left it.
    const tab = dock.getByRole('tab', { name: 'Terminal' });
    await tab.click();
    await expect(dockScreen).toBeVisible();
    await expect(sessions).toHaveCount(2);
    await expect(sessions.nth(1)).toContainText('in dock');
    await expect(tab).toBeFocused();

    await dockScreen.locator('textarea').focus();
    await page.keyboard.type('echo dock-mark');
    await page.keyboard.press('Enter');
    await expect(dockScreen.locator('.xterm-rows')).toContainText('dock-mark');
    await expect(centre.locator('[data-testid="terminal"]:visible .xterm-rows')).toContainText(
      'centre-mark',
    );
    await expect(centre.locator('[data-testid="terminal"]:visible .xterm-rows')).not.toContainText(
      'dock-mark',
    );

    // Its row in the sidebar brings the dock's terminal back, ready to type in.
    await dock.getByRole('tab', { name: 'Changes' }).click();
    await expect(dockScreen).toHaveCount(0);
    await sessions.nth(1).getByRole('button').first().click();
    await expect(tab).toHaveAttribute('aria-selected', 'true');
    await expect(dockScreen.locator('textarea')).toBeFocused();
    await expect(dockScreen.locator('.xterm-rows')).toContainText('dock-mark');

    // Showing it again reuses the same shell.
    await dock.getByRole('tab', { name: 'Files' }).click();
    await tab.click();
    await expect(sessions).toHaveCount(2);
  } finally {
    await killSessions(page);
    await launched.close();
  }
});
