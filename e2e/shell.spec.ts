import { once } from 'node:events';
import { rm } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { answerConfirmations, askedConfirmations } from './quit-helpers';
import { rowOf, runFromPalette } from './sidebar-helpers';
import { launchWorkspace, type LaunchedWorkspace } from './workspace';
import { processesMentioning } from './preview-helpers';
import { testShellEnv, typeInTerminal } from './terminal-helpers';

const mac = process.platform === 'darwin';
const closeTerminal = mac ? 'Meta+w' : 'Control+Shift+w';

let launched: LaunchedWorkspace;

test.beforeEach(async () => {
  launched = await launchWorkspace(testShellEnv);
});

test.afterEach(async () => {
  await launched.close();
});

const sessionCount = (page: Page) =>
  page.evaluate(() => window.disnodo.terminal.list().then((list) => list.length));

test('closing a terminal with a running job asks first', async () => {
  const { app, window: page } = launched;
  await typeInTerminal(page, 'sleep 30');
  await answerConfirmations(app, 1);
  await page.keyboard.press(closeTerminal);
  await expect.poll(() => askedConfirmations(app)).toEqual(['Close the terminal running sleep?']);
  expect(await sessionCount(page)).toBe(1);

  await answerConfirmations(app, 0);
  await page.keyboard.press(closeTerminal);
  await expect.poll(() => sessionCount(page)).toBe(0);
  await expect(page.getByRole('group', { name: 'Start a session' })).toBeVisible();
});

test('forgetting a workspace whose folder is gone asks before it ends a running job', async () => {
  const { app, window: page } = launched;
  await typeInTerminal(page, 'sleep 41');
  await expect.poll(() => processesMentioning('^sleep 41$').length).toBe(1);
  await rm(launched.worktree, { recursive: true });
  await app.evaluate(({ app: electron, BrowserWindow }) => {
    electron.emit('browser-window-focus', {}, BrowserWindow.getAllWindows()[0]);
  });
  await expect(rowOf(page, 'Fixture work')).toContainText('missing');

  await answerConfirmations(app, 1);
  await runFromPalette(page, 'Forget workspace', /Forget workspace/);
  await expect
    .poll(() => askedConfirmations(app))
    .toEqual(['Forget Fixture work with sleep running?']);
  await expect(rowOf(page, 'Fixture work')).toHaveCount(1);
  expect(await sessionCount(page)).toBe(1);
  expect(processesMentioning('^sleep 41$')).toHaveLength(1);

  await answerConfirmations(app, 0);
  await runFromPalette(page, 'Forget workspace', /Forget workspace/);
  await expect(rowOf(page, 'Fixture work')).toHaveCount(0);
  await expect.poll(() => sessionCount(page)).toBe(0);
  await expect.poll(() => processesMentioning('^sleep 41$')).toEqual([]);
});

test('quitting with a running job asks first, then ends it before exiting', async () => {
  const { app, window: page } = launched;
  await typeInTerminal(page, 'sleep 37');
  await expect.poll(() => processesMentioning('^sleep 37$').length).toBe(1);
  const [sleeper] = processesMentioning('^sleep 37$');

  await answerConfirmations(app, 1);
  await app.evaluate(({ app: electronApp }) => {
    electronApp.quit();
  });
  await expect.poll(() => askedConfirmations(app)).toEqual(['Quit with sleep running?']);
  expect(await sessionCount(page)).toBe(1);

  await answerConfirmations(app, 0);
  const exited = once(app.process(), 'exit');
  // Deferred, so the evaluation returns before the app starts exiting.
  await app.evaluate(({ app: electronApp }) => {
    setImmediate(() => {
      electronApp.quit();
    });
  });
  expect(await exited).toEqual([0, null]);
  expect(processesMentioning('^sleep 37$')).not.toContain(sleeper);
});
