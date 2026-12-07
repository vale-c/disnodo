import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { focusNow, keyboardInTerminal, offered, withWorld } from './docket-world';
import { openedInBrowser } from './launch';
import { waitForPreview } from './preview-helpers';
import { quitApp } from './quit-helpers';
import { rowOf, runFromPalette, startSession } from './sidebar-helpers';
import {
  isProcessAlive,
  pointIn,
  testShellEnv,
  typeInTerminal,
  waitForTerminal,
} from './terminal-helpers';
import { launchWorkspace, viteCommand } from './workspace';

const commandKey = process.platform === 'darwin' ? 'Meta' : 'Control';
const gesture = process.platform === 'darwin' ? '⌘ click' : 'Ctrl+click';
const note = (page: Page) => page.getByTestId('link-note');
const menu = (page: Page) => page.getByRole('menu');

/**
 * Moves the pointer onto `text` from the row below, as a hand arrives from somewhere. xterm
 * looks for the links of a row when the pointer enters the row, and keeps what it found until
 * the pointer is on another.
 */
async function pointAt(page: Page, text: string): Promise<{ x: number; y: number }> {
  const at = await pointIn(page, text);
  await page.mouse.move(at.x, at.y + at.row);
  await page.mouse.move(at.x, at.y);
  return at;
}

/** Follows the link shown as `text` the way the user does. */
async function follow(page: Page, text: string): Promise<void> {
  const { x, y } = await pointAt(page, text);
  await page.keyboard.down(commandKey);
  await page.mouse.click(x, y);
  await page.keyboard.up(commandKey);
}

const opened = (app: ElectronApplication) => expect.poll(() => openedInBrowser(app));

test('a link in the output opens in the browser, at a prompt and in an interface that takes the mouse', async () => {
  await withWorld({ workspaces: [[0, 'Mine']] }, async ({ app, page }) => {
    await startSession(page, 'Mine', 'Terminal');
    await typeInTerminal(page, "printf 'see %s today\\n' https://example.com/printed");
    await waitForTerminal(page, /see https:\/\/example\.com\/printed today/);

    // Under the pointer a link says where it leads and how to follow it.
    const printed = await pointAt(page, 'https://example.com/printed');
    await expect(note(page)).toHaveText(`${gesture} to open https://example.com/printed`);
    // A plain click is the program's, and selects text. It opens nothing.
    await page.mouse.click(printed.x, printed.y);
    await page.mouse.move(5, 5);
    await expect(note(page)).toHaveCount(0);
    await follow(page, 'https://example.com/printed');
    await opened(app).toEqual(['https://example.com/printed']);

    // A link a program marks leads where it says, not where its words do or where a name
    // before the host pretends. The note shows the address that opens, and its host apart.
    await typeInTerminal(
      page,
      "printf '\\033]8;;HTTPS://docs.example.org@EXAMPLE.com/marked?x=1\\033\\\\example.org docs\\033]8;;\\033\\\\\\n'",
    );
    await waitForTerminal(page, /^.*\n?.*example\.org docs\s*bash/s);
    await page.mouse.move(5, 5);
    await pointAt(page, 'example.org docs');
    await expect(note(page)).toHaveText(`${gesture} to open https://example.com/marked?x=1`);
    await expect(note(page).locator('strong')).toHaveText('example.com');
    await follow(page, 'example.org docs');
    await opened(app).toEqual(['https://example.com/printed', 'https://example.com/marked?x=1']);

    // An interface on the alternate screen that asks for the mouse, as an agent's does. The
    // plain click reaches it and opens nothing. The held key opens the link.
    await typeInTerminal(
      page,
      "printf '\\033[?1049h\\033[?1000h\\033[?1006h\\033[H'; printf 'go %s here\\n' https://example.com/interface; cat -v",
    );
    await waitForTerminal(page, /go https:\/\/example\.com\/interface here/);
    const inside = await pointAt(page, 'https://example.com/interface');
    await page.mouse.click(inside.x, inside.y);
    await waitForTerminal(page, /\^\[\[<0;\d+;\d+M/);
    expect(await openedInBrowser(app)).toHaveLength(2);
    await follow(page, 'https://example.com/interface');
    await opened(app).toEqual([
      'https://example.com/printed',
      'https://example.com/marked?x=1',
      'https://example.com/interface',
    ]);
    await page.keyboard.press('Control+c');
    await typeInTerminal(page, "printf '\\033[?1006l\\033[?1000l\\033[?1049l'");

    // The runtime refuses what it does not open, and the window says so in its words.
    await typeInTerminal(
      page,
      `clear; printf '\\033]8;;https://example.com/%s\\033\\\\far too long\\033]8;;\\033\\\\\\n' "$(head -c 9000 /dev/zero | tr '\\0' a)"`,
    );
    await waitForTerminal(page, /far too long\s*bash/);
    await page.mouse.move(5, 5);
    await follow(page, 'far too long');
    // It has no address to show, so the pointer on it shows none.
    await expect(note(page)).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveText('Disnodo opens only http and https links.');
    expect(await openedInBrowser(app)).toHaveLength(3);
  });
});

test('the page of a running workspace opens in the browser', async () => {
  const launched = await launchWorkspace(testShellEnv, {
    repo: { app: true, recipe: { run: viteCommand() } },
    approve: true,
  });
  try {
    const { app, window: page } = launched;
    await waitForPreview(page);
    const [workspace] = await page.evaluate(() => window.disnodo.workspaces.list());
    const environment = workspace!.environment;
    const address = environment.phase === 'running' ? environment.page?.url : undefined;
    expect(address).toMatch(/^http:\/\/(localhost|127\.0\.0\.1):\d+/);

    await runFromPalette(page, 'Open page in browser', /^Open page in browser/);
    await opened(app).toEqual([new URL(address!).href]);

    // The row's menu offers it in the same words.
    await rowOf(page, 'Fixture work').click({ button: 'right' });
    await menu(page).getByRole('menuitem', { name: 'Open page in browser' }).click();
    await opened(app).toHaveLength(2);
  } finally {
    await launched.close();
  }
});

test('a workspace opens in the editor the developer chose, and the choice is kept', async () => {
  const pids: number[] = [];
  try {
    await withWorld(
      {
        editors: ['code', 'zeditor'],
        workspaces: [
          [0, 'Mine'],
          [0, 'Other'],
        ],
      },
      async (world) => {
        const { page, made } = world;
        const starts = async () => {
          const all = await world.editorStarts();
          pids.push(...all.map(({ pid }) => pid).filter((pid) => !pids.includes(pid)));
          return all.map(({ launcher, args, cwd }) => ({ launcher, args, cwd }));
        };
        const offersIn = async (row: number) => {
          await page.locator(`nav [data-slot="${row}"]`).click({ button: 'right' });
          const titles = await menu(page).getByRole('menuitem').allTextContents();
          return titles;
        };
        await startSession(page, 'Mine', 'Terminal');

        // With none chosen, each editor found is offered after the folder it opens.
        const first = await offersIn(1);
        expect(first).toEqual(expect.arrayContaining(['Open in VS Code', 'Open in Zed']));
        expect(first[first.indexOf('Open workspace folder') + 1]).toMatch(/^Open in /);
        // Opening in one is the choice.
        await menu(page).getByRole('menuitem', { name: 'Open in Zed' }).click();
        const mine = made.get('Mine')!.path;
        await expect.poll(starts).toEqual([{ launcher: 'zeditor', args: [mine], cwd: mine }]);
        await expect(
          page.getByRole('status').filter({ hasText: 'Workspaces now open in Zed.' }),
        ).toBeVisible();
        expect(await focusNow(page)).toEqual(keyboardInTerminal);

        // From then on only the chosen editor is offered, for every workspace and in the palette.
        const second = await offersIn(2);
        expect(second).toContain('Open in Zed');
        expect(second).not.toContain('Open in VS Code');
        await page.keyboard.press('Escape');
        expect(await offered(page, 'Open in ')).toEqual(['Open in Zed']);
        await page.keyboard.press('Escape');

        // The palette changes the choice.
        await runFromPalette(page, 'Use VS Code as the editor', /^Use VS Code as the editor/);
        await expect(
          page.getByRole('status').filter({ hasText: 'Workspaces now open in VS Code.' }),
        ).toBeVisible();
        await runFromPalette(page, 'Open in VS Code', /^Open in VS Code/);
        await expect.poll(starts).toEqual([
          { launcher: 'zeditor', args: [mine], cwd: mine },
          { launcher: 'code', args: [mine], cwd: mine },
        ]);

        // An editor is the developer's own program. Quitting Disnodo asks nothing about it and
        // leaves it running.
        await quitApp(world);
        expect(pids).toHaveLength(2);
        expect(pids.map(isProcessAlive)).toEqual([true, true]);

        // The choice is there after a restart.
        const { window: again } = await world.relaunch();
        await rowOf(again, 'Other').click();
        await rowOf(again, 'Other').click({ button: 'right' });
        const kept = await again.getByRole('menu').getByRole('menuitem').allTextContents();
        expect(kept).toContain('Open in VS Code');
        expect(kept).not.toContain('Open in Zed');
        await again.keyboard.press('Escape');
        expect(await offered(again, 'Use Zed')).toEqual(['Use Zed as the editor']);
        await again.keyboard.press('Escape');
      },
    );
  } finally {
    for (const pid of pids) {
      try {
        process.kill(pid);
      } catch {
        // It ended by itself.
      }
    }
  }
});
