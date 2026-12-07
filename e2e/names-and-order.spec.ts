import { existsSync } from 'node:fs';
import { rename, rm } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { focusNow, keyboardInTerminal, visibleTerminal, withWorld } from './docket-world';
import { burst } from './keys';
import { processesMentioning } from './preview-helpers';
import { answerConfirmations, askedConfirmations, quitApp } from './quit-helpers';
import { listSessions, runFromPalette, startSession, tree } from './sidebar-helpers';
import { typeInTerminal } from './terminal-helpers';

const menu = (page: Page) => page.getByRole('menu');
const field = (page: Page) => tree(page).getByRole('textbox');
const textOf = async (page: Page) =>
  ((await visibleTerminal(page).locator('.xterm-rows').textContent()) ?? '').replaceAll(' ', ' ');
/** The names the sidebar lists, by slot. */
const listed = (page: Page) =>
  page.locator('nav [data-slot] > [data-voice="name"]').allTextContents();

/** While a menu is open the rest of the window is hidden from roles, so a row is found by its slot. */
const pick = async (page: Page, slot: number, item: string) => {
  await page.locator(`nav [data-slot="${slot}"]`).click({ button: 'right' });
  await menu(page).getByRole('menuitem', { name: item }).click();
};

test('a name is edited where it is read, and no key typed meanwhile or straight after goes astray', async () => {
  await withWorld(
    {
      workspaces: [
        [0, 'Mine'],
        [0, 'Other'],
      ],
    },
    async (world) => {
      const { page, projects } = world;
      await startSession(page, 'Mine', 'Terminal');
      await page.keyboard.type('echo a');
      await expect.poll(() => textOf(page)).toContain('echo a');

      // Keys behind the Enter that picks Rename, with no wait, are the new name.
      await page.locator('nav [data-slot="2"]').click({ button: 'right' });
      await menu(page).getByRole('menuitem', { name: 'Rename workspace' }).hover();
      await burst(page, 'Enter', 'second');
      await expect(field(page)).toBeFocused();
      await expect(field(page)).toHaveAccessibleName('Name of Other');
      await expect(field(page)).toHaveValue('second');
      // Keys behind the Enter that keeps it reach the terminal, and nothing before did.
      await burst(page, 'Enter', 'b');
      await expect.poll(() => textOf(page)).toMatch(/echo ab\s*$/);
      await expect(field(page)).toHaveCount(0);
      await expect.poll(() => listed(page)).toEqual(['Mine', 'second']);

      // From the palette the name on screen is edited. Esc keeps the old one.
      await runFromPalette(page, 'Rename workspace', /Rename workspace/);
      await expect(field(page)).toBeFocused();
      await expect(field(page)).toHaveValue('Mine');
      await page.keyboard.type('Thrown away');
      await burst(page, 'Escape', 'c');
      await expect.poll(() => textOf(page)).toMatch(/echo abc\s*$/);
      expect(await listed(page)).toEqual(['Mine', 'second']);

      // A name that cannot be kept leaves the field open and says why.
      await pick(page, 1, 'Rename workspace');
      await page.keyboard.press('Backspace');
      await page.keyboard.press('Enter');
      await expect(page.getByRole('alert')).toHaveText('A workspace needs a name.');
      await expect(field(page)).toBeFocused();
      await page.keyboard.type('second');
      await page.keyboard.press('Enter');
      await expect(page.getByRole('alert')).toHaveText(
        `${projects[0]!.name} already has a workspace named second.`,
      );
      await expect(field(page)).toBeFocused();
      await expect(field(page)).toHaveAttribute('aria-invalid', 'true');
      // A command ends the edit, and the palette it opens returns the keyboard to the terminal.
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+Shift+p');
      const palette = page.getByRole('dialog', { name: 'Command palette' });
      await expect(palette).toBeVisible();
      await expect(field(page)).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(palette).toBeHidden();
      expect(await focusNow(page)).toEqual(keyboardInTerminal);
      expect(await listed(page)).toEqual(['Mine', 'second']);

      // A press elsewhere keeps the old name too.
      await pick(page, 2, 'Rename workspace');
      await page.keyboard.type('Dropped');
      await visibleTerminal(page).click();
      await expect(field(page)).toHaveCount(0);
      expect(await listed(page)).toEqual(['Mine', 'second']);
      await page.keyboard.type('d');
      await expect.poll(() => textOf(page)).toMatch(/echo abcd\s*$/);

      // A session's name holds over its program's title, and clearing it returns that title.
      const session = tree(page).getByRole('list', { name: 'Mine sessions' }).locator('li');
      const programTitle = (await session.locator('button').first().textContent()) ?? '';
      await runFromPalette(page, 'Rename terminal', /Rename terminal/);
      await expect(field(page)).toHaveValue(programTitle);
      await page.keyboard.type('API');
      await burst(page, 'Enter', 'e');
      await expect.poll(() => textOf(page)).toMatch(/echo abcde\s*$/);
      await expect(session).toContainText('API');
      await page.keyboard.press('Control+u');
      await typeInTerminal(page, String.raw`printf '\033]0;from the program\007'`);
      await session.click({ button: 'right' });
      await menu(page).getByRole('menuitem', { name: 'Rename terminal' }).click();
      await expect(field(page)).toHaveValue('API');
      await page.keyboard.press('Backspace');
      await page.keyboard.press('Enter');
      await expect(session).toContainText('from the program');
      expect(await focusNow(page)).toEqual(keyboardInTerminal);

      // Begun with the keyboard on a row, the edit gives the keyboard back to that row.
      const second = page.locator('nav button[data-slot="2"]');
      await second.focus();
      await page.keyboard.press('Shift+F10');
      await menu(page).getByRole('menuitem', { name: 'Rename workspace' }).click();
      await expect(field(page)).toBeFocused();
      await page.keyboard.type('Third');
      await page.keyboard.press('Enter');
      await expect(second).toBeFocused();
      await expect(second).toContainText('Third');
    },
  );
});

test('names and order are the user’s, the slot digits follow, and both survive a relaunch', async () => {
  await withWorld(
    {
      workspaces: [
        [0, 'One'],
        [0, 'Two'],
        [0, 'Three'],
      ],
    },
    async (world) => {
      const { page } = world;
      await pick(page, 3, 'Move workspace up');
      await expect.poll(() => listed(page)).toEqual(['One', 'Three', 'Two']);
      await pick(page, 2, 'Move workspace up');
      await expect.poll(() => listed(page)).toEqual(['Three', 'One', 'Two']);
      // The ends of the list offer only the way that exists.
      await page.locator('nav [data-slot="1"]').click({ button: 'right' });
      await expect(menu(page).getByRole('menuitem', { name: /^Move workspace/ })).toHaveText([
        'Move workspace down',
      ]);
      await page.keyboard.press('Escape');
      await pick(page, 2, 'Rename workspace');
      await page.keyboard.type('Uno');
      await page.keyboard.press('Enter');
      await expect.poll(() => listed(page)).toEqual(['Three', 'Uno', 'Two']);
      // The palette moves the workspace on screen in the same words.
      await page.locator('nav [data-slot="3"]').click();
      await runFromPalette(page, 'Move workspace up', /Move workspace up/);
      await expect.poll(() => listed(page)).toEqual(['Three', 'Two', 'Uno']);
      // Its branch and folder kept theirs.
      const uno = (await page.evaluate(() => window.disnodo.workspaces.list())).find(
        ({ name }) => name === 'Uno',
      );
      expect(uno).toMatchObject({ branch: 'one', path: world.made.get('One')!.path });

      await quitApp(world);
      const { window: relaunched } = await world.relaunch();
      await expect.poll(() => listed(relaunched)).toEqual(['Three', 'Two', 'Uno']);
    },
  );
});

test('forgetting a project whose folder is gone removes only its records, and asks before it ends a job', async () => {
  await withWorld(
    {
      repos: [{}, {}],
      workspaces: [
        [0, 'Left'],
        [1, 'Stays'],
      ],
    },
    async (world) => {
      const { app, page, projects, repos, made } = world;
      const [gone, kept] = projects;
      await startSession(page, 'Stays', 'Terminal');
      await startSession(page, 'Left', 'Terminal');
      await typeInTerminal(page, 'sleep 43');
      await expect.poll(() => processesMentioning('^sleep 43$').length).toBe(1);

      // A project with workspaces whose folder is there cannot be forgotten.
      const projectRow = (name: string) =>
        tree(page).getByRole('region', { name }).locator('h3').first();
      await projectRow(gone!.name).click({ button: 'right' });
      await expect(menu(page).getByRole('menuitem')).toHaveText(['New workspace']);
      await page.keyboard.press('Escape');

      const moved = `${repos[0]!.root}-moved`;
      await rename(repos[0]!.root, moved);
      try {
        await app.evaluate(({ app: electron, BrowserWindow }) => {
          electron.emit('browser-window-focus', {}, BrowserWindow.getAllWindows()[0]);
        });
        await expect
          .poll(async () => {
            const all = await page.evaluate(() => window.disnodo.workspaces.projects());
            return all.find(({ id }) => id === gone!.id)?.gone;
          })
          .toBe(true);

        // Cancel changes nothing.
        await answerConfirmations(app, 1);
        await runFromPalette(page, 'Forget project', /Forget project/);
        await expect
          .poll(() => askedConfirmations(app))
          .toEqual([`Forget ${gone!.name} with sleep running?`]);
        expect((await listSessions(page)).length).toBe(2);
        expect(processesMentioning('^sleep 43$')).toHaveLength(1);
        expect(
          (await page.evaluate(() => window.disnodo.workspaces.projects())).map(({ id }) => id),
        ).toEqual([gone!.id, kept!.id]);

        await answerConfirmations(app, 0);
        await runFromPalette(page, 'Forget project', /Forget project/);
        await expect(page.getByRole('status')).toHaveText(
          `Forgot ${gone!.name}. No file was changed. Its workspace folder stays in ${gone!.workspacesDisplayRoot}.`,
        );
        await expect.poll(() => processesMentioning('^sleep 43$')).toEqual([]);
        expect(
          (await page.evaluate(() => window.disnodo.workspaces.projects())).map(({ id }) => id),
        ).toEqual([kept!.id]);
        const sessions = await listSessions(page);
        expect(sessions.map(({ workspaceId }) => workspaceId)).toEqual([made.get('Stays')!.id]);
        // The checkout and the moved folder are as they were.
        expect(existsSync(`${made.get('Left')!.path}/README.md`)).toBe(true);
        expect(existsSync(`${moved}/.git/worktrees`)).toBe(true);
        // The keyboard is in the terminal of the workspace that is left.
        await expect.poll(() => focusNow(page)).toEqual(keyboardInTerminal);
      } finally {
        await rm(moved, { recursive: true, force: true });
      }
    },
  );
});
