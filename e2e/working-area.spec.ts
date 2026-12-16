import { expect, test } from '@playwright/test';
import { chords, slotChord } from './keys';
import { listSessions, openDockTab, openTerminal, rowOf, terminalText, typeInTerminal } from './ui';
import { createWorkspace, launchWorkspace } from './workspace';

test('a solo agent gains a session list when a shell opens, and both stay in the working area', async () => {
  const launched = await launchWorkspace({}, { session: 'Claude Code' });
  const { window: page } = launched;
  const centre = page.getByRole('region', { name: 'Terminal' });
  const dock = page.getByRole('region', { name: 'Dock' });
  const sessions = page.getByRole('list', { name: 'Fixture work terminals' }).getByRole('listitem');
  const input = centre.locator('[data-testid="terminal"]:visible textarea');
  try {
    await expect(sessions).toHaveCount(0);
    await expect(centre.locator('header')).not.toContainText('Fixture work');
    await expect(centre.locator('header')).not.toContainText('Claude Code');

    await page.keyboard.press(chords.palette);
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    await expect(palette.getByRole('combobox')).toBeFocused();
    await expect(
      palette.getByRole('option', { name: /Next terminal|Previous terminal/ }),
    ).toHaveCount(0);
    await page.keyboard.press('Escape');

    const changes = await openDockTab(page, 'Changes');
    await expect(dock.getByRole('tab', { name: /^Terminal/ })).toHaveCount(0);
    await expect.poll(() => listSessions(page)).toHaveLength(1);
    await changes.press('ArrowRight');
    await expect(dock.getByRole('tab', { name: 'Files' })).toBeFocused();
    await expect(dock.getByRole('tab', { name: 'Files' })).toHaveAttribute('aria-selected', 'true');

    const hideDock = dock.getByRole('button', { name: 'Hide dock' });
    await page.keyboard.press('Tab');
    await expect(hideDock).toBeFocused();
    await hideDock.press('Enter');
    await expect(input).toBeFocused();

    await openDockTab(page, 'Files');
    await page.keyboard.press(chords.newTerminal);
    await expect(sessions).toHaveCount(2);
    await expect(input).toBeFocused();
    await expect.poll(() => terminalText(page)).toContain('$');
    await typeInTerminal(page, "printf 'shell-%s\\n' retained");
    await expect.poll(() => terminalText(page)).toContain('shell-retained');

    await page.keyboard.press('Control+Tab');
    await expect(input).toBeFocused();
    await expect.poll(() => terminalText(page)).toContain('status protocol supported');
    await page.keyboard.press('Control+Shift+Tab');
    await expect(input).toBeFocused();
    await expect.poll(() => terminalText(page)).toContain('shell-retained');

    const second = await createWorkspace(page, launched.project, 'Check another task');
    await page.getByText(second.name, { exact: true }).click();
    await openTerminal(page);
    await expect(dock).toHaveCount(0);

    await page.keyboard.press(slotChord(1));
    await expect(dock.getByRole('tab', { name: 'Files' })).toHaveAttribute('aria-selected', 'true');
    await expect(input).toBeFocused();
    await expect.poll(() => terminalText(page)).toContain('shell-retained');
    await page.keyboard.press(chords.closeTerminal);
    await expect(input).toBeFocused();
    await expect.poll(() => terminalText(page)).toContain('status protocol supported');
    await expect(sessions).toHaveCount(0);
  } finally {
    await launched.close();
  }
});

test('the legacy dock follows the task it was open on at upgrade', async () => {
  const launched = await launchWorkspace({}, { session: false });
  try {
    const { window: page, workspace } = launched;
    const other = await createWorkspace(page, launched.project, 'Check another task');
    await rowOf(page, workspace.name).click();
    await page.evaluate((id) => {
      localStorage.removeItem('disnodo:task-docks');
      localStorage.setItem('disnodo:dock-tabs', JSON.stringify({ [id]: 'terminal' }));
      localStorage.setItem('disnodo:dock', 'true');
    }, workspace.id);
    await page.reload();
    const changes = page.getByRole('tab', { name: /^Changes/ });
    await expect(changes).toHaveAttribute('aria-selected', 'true');

    await rowOf(page, other.name).click();
    await page.reload();
    await expect(page.getByRole('button', { name: /^Show dock/ })).toBeVisible();
    await rowOf(page, workspace.name).click();
    await expect(changes).toHaveAttribute('aria-selected', 'true');
    await expect.poll(() => listSessions(page)).toHaveLength(0);
  } finally {
    await launched.close();
  }
});
