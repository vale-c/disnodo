import { expect, test, type Page } from '@playwright/test';
import {
  focusNow,
  keyboardInTerminal,
  sessionsIn,
  visibleTerminal,
  withWorld,
} from './docket-world';
import { burst } from './keys';
import { listSessions, paletteChord, startSession } from './sidebar-helpers';

const menu = (page: Page) => page.getByRole('menu');
const textOf = async (page: Page) =>
  ((await visibleTerminal(page).locator('.xterm-rows').textContent()) ?? '').replaceAll(' ', ' ');

/** While a menu is open the rest of the window is hidden from roles, so a row is found by its slot. */
const openMenuOf = async (page: Page, slot: number) => {
  await page.locator(`nav button[data-slot="${slot}"]`).click({ button: 'right' });
  await expect(menu(page)).toBeVisible();
};

test('a row menu takes the keyboard and gives it back to the terminal that had it, whichever way the menu ends', async () => {
  await withWorld(
    {
      workspaces: [
        [0, 'Mine'],
        [0, 'Other'],
      ],
    },
    async (world) => {
      const { app, page } = world;
      await startSession(page, 'Other', 'Terminal');
      await startSession(page, 'Mine', 'Terminal');
      await page.keyboard.type('echo a');
      await expect.poll(() => textOf(page)).toContain('echo a');

      // Keys behind Escape, with no wait, reach the terminal and not the menu or the row.
      await openMenuOf(page, 2);
      await expect(menu(page)).toHaveAccessibleName('Actions for Other');
      await burst(page, 'Escape', 'b');
      await expect.poll(() => textOf(page)).toMatch(/echo ab\s*$/);
      await expect(menu(page)).toHaveCount(0);

      // So do keys behind the Enter that runs an item, and the item acted on the row's own workspace.
      await openMenuOf(page, 2);
      await menu(page).getByRole('menuitem', { name: 'Copy branch name' }).hover();
      await burst(page, 'Enter', 'c');
      await expect.poll(() => textOf(page)).toMatch(/echo abc\s*$/);
      expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe('other');
      await expect(page.getByRole('status')).toHaveText('Copied the branch name of Other.');

      // A command ends the menu. The palette it opens returns the keyboard to the terminal.
      await openMenuOf(page, 2);
      await page.keyboard.press(paletteChord);
      const palette = page.getByRole('dialog', { name: 'Command palette' });
      await expect(palette).toBeVisible();
      await expect(menu(page)).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(palette).toBeHidden();
      expect(await focusNow(page)).toEqual(keyboardInTerminal);

      // A press outside ends the menu and does nothing else.
      await openMenuOf(page, 2);
      await page.locator('nav button[data-slot="2"]').click({ force: true });
      await expect(menu(page)).toHaveCount(0);
      await expect.poll(() => focusNow(page)).toEqual(keyboardInTerminal);
      await expect(page.locator('nav button[data-slot="1"]')).toHaveAttribute(
        'aria-current',
        'true',
      );

      // Archiving another row from its menu leaves this terminal the keyboard, and the notice's
      // Restore brings the workspace back without the session that the archive ended.
      const [mine] = await sessionsIn(world, 'Mine');
      await openMenuOf(page, 2);
      await menu(page).getByRole('menuitem', { name: 'Archive workspace' }).click();
      const notice = page.getByRole('status');
      await expect(notice).toContainText('Archived Other');
      await notice.getByRole('button', { name: 'Restore workspace' }).click();
      await expect(page.locator('nav button[data-slot="2"]')).toBeVisible();
      expect((await listSessions(page)).map(({ id }) => id)).toEqual([mine!.id]);
      await page.keyboard.type('d');
      await expect.poll(() => textOf(page)).toMatch(/echo abcd\s*$/);
    },
  );
});
