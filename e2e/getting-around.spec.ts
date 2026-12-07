import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, test, type ElectronApplication } from '@playwright/test';
import {
  asking,
  backButton,
  focusNow,
  keyboardInTerminal,
  landed,
  mac,
  newWorkspaceChord,
  nextChord,
  offered,
  say,
  sessionsIn,
  untilPaletteClosed,
  withWorld,
} from './docket-world';
import { burst, slotChord } from './keys';
import { launchApp, type LaunchedApp } from './launch';
import { quitApp } from './quit-helpers';
import { rowOf, runFromPalette, startSession } from './sidebar-helpers';
import { terminalText, waitForTerminal } from './terminal-helpers';

/** The digit no slot has, with the slots' modifier. */
const previousChord = slotChord(0);
const peekChord = mac ? 'Meta+Shift+k' : 'Control+Shift+k';

test('Previous workspace returns to the workspace shown before by every route, and from there back again, with the keys typed behind it', async () => {
  test.setTimeout(120_000);
  const plan = {
    workspaces: [
      [0, 'One'],
      [0, 'Two'],
      [0, 'Three'],
      [0, 'Gone'],
    ],
  } as const;
  await withWorld(plan, async (world) => {
    const { app, page, made } = world;
    await startSession(page, 'One', 'Terminal');
    // Until the window has shown a second workspace there is nowhere to go: the palette has
    // no such command, and the key changes nothing and reaches no shell.
    expect(await offered(page, 'Previous workspace')).toEqual([]);
    await page.keyboard.press(previousChord);
    await page.keyboard.type('echo tag-one\n');
    await waitForTerminal(page, /tag-one\s*tag-one/);
    expect(await landed(page)).toBe('One');
    await startSession(page, 'Two', 'Terminal');
    await page.keyboard.type('echo tag-two\n');
    await waitForTerminal(page, /tag-two\s*tag-two/);
    await startSession(page, 'Three', 'Claude Code');
    const [agent] = await sessionsIn(world, 'Three');

    const goTo = async (slot: number, name: string) => {
      await page.keyboard.press(slotChord(slot));
      await expect.poll(() => landed(page)).toBe(name);
    };
    const previous = async (name: string) => {
      await page.keyboard.press(previousChord);
      await expect.poll(() => landed(page)).toBe(name);
      await expect.poll(() => focusNow(page)).toEqual(keyboardInTerminal);
    };

    // Left by a slot key. Used twice, it is back where it started.
    await goTo(1, 'One');
    await previous('Three');
    await previous('One');

    // Left by a click on a row.
    await rowOf(page, 'Two').click();
    await expect.poll(() => landed(page)).toBe('Two');
    await previous('One');

    // Left through the palette, and returned through it, where the command has its name.
    await untilPaletteClosed(page, () => runFromPalette(page, 'Workspace: Two', /^Workspace: Two/));
    await expect.poll(() => landed(page)).toBe('Two');
    await untilPaletteClosed(page, () =>
      runFromPalette(page, 'Previous workspace', /^Previous workspace/),
    );
    await expect.poll(() => landed(page)).toBe('One');
    await expect.poll(() => focusNow(page)).toEqual(keyboardInTerminal);

    // Left by Next. It reaches the place Back would have, so Back has nothing left to offer.
    await say(page, agent!.id, `ask permission ${asking}`);
    await expect(rowOf(page, 'Three')).toHaveAttribute('data-needs', 'blocked');
    await page.keyboard.press(nextChord);
    await expect.poll(() => landed(page)).toBe('Three');
    await expect(backButton(page)).toHaveAccessibleName('Back to One');
    await previous('One');
    await expect(backButton(page)).toHaveCount(0);

    // The form for a new workspace is left for the workspace it covered, and the one before
    // that workspace is still the one before it.
    await page.keyboard.press(newWorkspaceChord);
    await expect.poll(() => landed(page)).toBeNull();
    await previous('One');
    await previous('Three');

    // Letters typed straight behind the chord reach the workspace it goes to, and no other.
    await goTo(2, 'Two');
    await goTo(1, 'One');
    await burst(page, 0, 'qqa');
    await expect.poll(() => landed(page)).toBe('Two');
    await waitForTerminal(page, /tag-two\s*\S*\$ qqa/);
    await previous('One');
    await page.keyboard.type('back-a');
    await waitForTerminal(page, /back-a/);
    expect(await terminalText(page)).not.toContain('qq');

    // Over a peek it goes where it would have gone, and the peek does not follow.
    const peek = page.getByRole('complementary', { name: /^Peek at / });
    await page.keyboard.press(peekChord);
    await expect(peek).toHaveAccessibleName('Peek at Three');
    await previous('Two');
    await expect(peek).toHaveCount(0);
    await waitForTerminal(page, /tag-two\s*\S*\$ qqa/);

    // A workspace that is forgotten is nowhere to return to.
    const gone = made.get('Gone')!;
    await goTo(4, 'Gone');
    await goTo(1, 'One');
    expect(await offered(page, 'Previous workspace')).toHaveLength(1);
    await rm(gone.path, { recursive: true });
    await app.evaluate(({ app: electron, BrowserWindow }) => {
      electron.emit('browser-window-focus', {}, BrowserWindow.getAllWindows()[0]);
    });
    await expect(rowOf(page, 'Gone')).toContainText('missing');
    expect(await page.evaluate((id) => window.disnodo.workspaces.forget(id), gone.id)).toEqual({
      ok: true,
    });
    await expect(rowOf(page, 'Gone')).toHaveCount(0);
    expect(await offered(page, 'Previous workspace')).toEqual([]);
    await page.keyboard.press(previousChord);
    await page.keyboard.type('still-one');
    await waitForTerminal(page, /still-one/);
    expect(await landed(page)).toBe('One');
  });
});

interface Bounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const windowOf = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) => {
    const [window] = BrowserWindow.getAllWindows();
    if (!window) throw new Error('no window');
    return {
      bounds: window.getBounds(),
      normal: window.getNormalBounds(),
      maximized: window.isMaximized(),
    };
  });

const moveWindow = (app: ElectronApplication, bounds: Bounds) =>
  app.evaluate(({ BrowserWindow }, to) => {
    BrowserWindow.getAllWindows()[0]?.setBounds(to);
  }, bounds);

/**
 * What the state file holds for the window, read beside the app that writes it. A read that
 * meets a write in progress gives nothing, and the caller asks again.
 */
function storedWindow(userDataDir: string): unknown {
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(join(userDataDir, 'state.db'), { readOnly: true });
    return db.prepare("SELECT value FROM preferences WHERE key = 'window'").get()?.['value'];
  } catch {
    return undefined;
  } finally {
    db?.close();
  }
}

test('the window reopens where it was, as large as it was and maximized if it was, on a display that is there', async () => {
  test.skip(
    process.env['DISNODO_E2E_HEADED'] === '1',
    'reads the bounds of the headless screen, which a real window manager does not give',
  );
  const runs: LaunchedApp[] = [];
  const launch = async (userDataDir?: string) => {
    const run = await launchApp(
      {},
      { keepUserData: true, ...(userDataDir !== undefined && { userDataDir }) },
    );
    runs.push(run);
    return run;
  };
  const untouched = await launch();
  const dir = untouched.userDataDir;
  try {
    // With nothing saved, the system places it: in the middle of the 1600 by 1000 screen.
    const centred = { x: 120, y: 70, width: 1360, height: 860 };
    const asPlaced = { bounds: centred, normal: centred, maximized: false };
    expect(await windowOf(untouched.app)).toEqual(asPlaced);
    await quitApp(untouched);

    // A window nobody moved reopens where the system put it.
    const first = await launch(dir);
    expect(await windowOf(first.app)).toEqual(asPlaced);
    const moved = { x: 40, y: 30, width: 1000, height: 700 };
    await moveWindow(first.app, moved);
    // Quit at once: closing writes what the wait for the window to rest has not.
    await quitApp(first);

    const second = await launch(dir);
    expect(await windowOf(second.app)).toEqual({ bounds: moved, normal: moved, maximized: false });
    expect(await second.window.evaluate(() => [innerWidth, innerHeight])).toEqual([1000, 700]);
    await second.app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.maximize();
    });
    // Written once the window rests, so a run that ends badly does not lose it.
    await expect.poll(() => storedWindow(dir)).toBe(JSON.stringify({ ...moved, maximized: true }));
    await quitApp(second);

    const third = await launch(dir);
    await expect.poll(async () => (await windowOf(third.app)).maximized).toBe(true);
    expect((await windowOf(third.app)).normal).toEqual(moved);
    // Left on a display that the next run does not have.
    await third.app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.unmaximize();
    });
    await expect.poll(async () => (await windowOf(third.app)).bounds).toEqual(moved);
    await moveWindow(third.app, { ...moved, x: 4000, y: 3000 });
    await quitApp(third);

    const fourth = await launch(dir);
    const middle = { x: 300, y: 150, width: 1000, height: 700 };
    expect(await windowOf(fourth.app)).toEqual({
      bounds: middle,
      normal: middle,
      maximized: false,
    });
  } finally {
    try {
      for (const run of runs) await run.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
});
