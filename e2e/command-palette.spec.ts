import { expect, test } from '@playwright/test';
import { chords } from './keys';
import { answerConfirmations, askedConfirmations } from './launch';
import { listSessions, rowOf, runFromPalette, waitForTerminal } from './ui';
import { createWorkspace, launchWorkspace } from './workspace';

test('work in a shell, review changes and switch tasks without a pointer', async () => {
  const running = await launchWorkspace({}, { session: false });
  try {
    const { window: page, project, app } = running;
    await createWorkspace(page, project, 'Investigate request latency');
    await expect(rowOf(page, 'Fixture work')).toHaveAttribute('aria-current', 'true');
    await page.keyboard.press(chords.newTerminal);
    const input = page.getByRole('textbox', { name: 'Terminal input' });
    await expect(input).toBeFocused();
    await page.keyboard.type('printf "# Review notes\\n" >> README.md; git diff --stat');
    await page.keyboard.press('Enter');
    await waitForTerminal(page, /1 file changed/);

    // Readline's kill-line must remain a terminal operation on every platform.
    await page.keyboard.type('printf "%s%s" readline -ok oops');
    for (let index = 0; index < 4; index++) await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Control+k');
    await page.keyboard.press('Enter');
    await waitForTerminal(page, /readline-okbash/);

    const palette = page.getByRole('dialog', { name: 'Command palette' });
    await page.keyboard.press(chords.palette);
    await expect(palette.getByRole('combobox')).toBeFocused();
    await page.keyboard.press('Escape');
    await page.keyboard.press(chords.palette);
    await expect(palette.getByRole('combobox')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(input).toBeFocused();

    await runFromPalette(page, 'changes', /Show changes/);
    await expect(page.getByRole('tab', { name: /Changes/ })).toBeFocused();
    await runFromPalette(page, 'files', /Show files/);
    await expect(page.getByRole('tab', { name: 'Files' })).toBeFocused();
    await runFromPalette(page, 'latency investigate', /Investigate request latency/);
    await expect(rowOf(page, 'Investigate request latency')).toHaveAttribute(
      'aria-current',
      'true',
    );
    await page.keyboard.press(chords.newTerminal);
    await expect(input).toBeFocused();
    await page.keyboard.type('sleep 26');
    await page.keyboard.press('Enter');
    await answerConfirmations(app, 1);
    await runFromPalette(page, 'close terminal', /Close terminal/);
    await expect.poll(() => askedConfirmations(app)).toEqual(['Close the terminal running sleep?']);
    await expect.poll(async () => (await listSessions(page)).length).toBe(2);
    await expect(input).toBeFocused();

    const task = rowOf(page, 'Fixture work');
    await task.focus();
    await page.keyboard.press('Shift+F10');
    const menu = page.getByRole('menu', { name: 'Actions for Fixture work' });
    await expect(menu.getByRole('menuitem', { name: 'Rename task' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(task).toBeFocused();
  } finally {
    await running.close();
  }
});

test('browse themes in the existing palette and restore or apply the preview', async () => {
  const running = await launchWorkspace();
  try {
    const { window: page } = running;
    const search = page.getByRole('button', { name: 'Search tasks and commands' });
    const themePicker = page.getByRole('dialog', { name: 'Change theme' });
    const preview = page.locator('html[data-theme-preview]');
    const appearance = () =>
      page.evaluate(async () => (await window.disnodo.settings.get()).appearance);
    await page.emulateMedia({ colorScheme: 'light' });
    const before = await appearance();
    const background = () =>
      page
        .locator('html')
        .evaluate((element) => getComputedStyle(element).getPropertyValue('--terminal-background'));
    const originalBackground = await background();
    const changeTheme = async () => {
      await page.getByRole('combobox').fill('appearance');
      await expect(page.getByRole('option').first()).toHaveText('Change theme');
      await page.keyboard.press('Enter');
      await expect(themePicker.getByRole('combobox')).toBeFocused();
    };

    await search.click();
    await changeTheme();
    await page.keyboard.press('ArrowDown');
    await expect(preview).toHaveCount(1);
    expect(await background()).not.toBe(originalBackground);
    expect(await appearance()).toEqual(before);
    await page.keyboard.press('Escape');
    await expect(search).toBeFocused();
    await expect(preview).toHaveCount(0);
    expect(await background()).toBe(originalBackground);

    await search.click();
    await changeTheme();
    await themePicker.getByRole('combobox').fill('flexoki');
    await expect(themePicker.getByRole('option', { selected: true })).toHaveText('Flexoki');
    await page.keyboard.press('Enter');
    await expect(themePicker).toBeHidden();
    await expect(preview).toHaveCount(0);
    const after = await appearance();
    expect([after.lightTheme, after.darkTheme]).toContain('flexoki');

    const settings = page.getByRole('button', { name: 'Settings', exact: true });
    await settings.click();
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    await expect(dialog).toBeVisible();
    await page.keyboard.press(chords.palette);
    await page.keyboard.press(chords.newTerminal);
    await expect(dialog).toBeVisible();
    await expect.poll(async () => (await listSessions(page)).length).toBe(1);
    await page.keyboard.press('Escape');
    await expect(settings).toBeFocused();
  } finally {
    await running.close();
  }
});
