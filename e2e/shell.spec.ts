import { rm } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { chords } from './keys';
import { answerConfirmations, askedConfirmations, quitApp } from './launch';
import { isProcessAlive, processesMentioning } from './processes';
import { rowOf, runFromPalette, typeInTerminal, waitForTerminal } from './ui';
import { launchWorkspace, type LaunchedWorkspace } from './workspace';

let launched: LaunchedWorkspace;

test.beforeEach(async () => {
  launched = await launchWorkspace();
});

test.afterEach(async () => {
  await launched.close();
});

const sessionCount = (page: Page) =>
  page.evaluate(() => window.disnodo.terminal.list().then((list) => list.length));

test('closing a terminal with a running job asks first', async () => {
  const { app, window: page } = launched;
  await typeInTerminal(page, 'sleep 30');
  await expect.poll(() => processesMentioning('^sleep 30$').length).toBe(1);
  await answerConfirmations(app, 1);
  await page.keyboard.press(chords.closeTerminal);
  await expect.poll(() => askedConfirmations(app)).toEqual(['Close the terminal running sleep?']);
  expect(await sessionCount(page)).toBe(1);

  await answerConfirmations(app, 0);
  await page.keyboard.press(chords.closeTerminal);
  await expect.poll(() => sessionCount(page)).toBe(0);
  await expect(page.getByRole('group', { name: 'Start an agent or a terminal' })).toBeVisible();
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
  await runFromPalette(page, 'Forget task', /Forget task/);
  await expect
    .poll(() => askedConfirmations(app))
    .toEqual(['Forget Fixture work with sleep running?']);
  await expect(rowOf(page, 'Fixture work')).toHaveCount(1);
  expect(await sessionCount(page)).toBe(1);
  expect(processesMentioning('^sleep 41$')).toHaveLength(1);

  await answerConfirmations(app, 0);
  await runFromPalette(page, 'Forget task', /Forget task/);
  await expect(rowOf(page, 'Fixture work')).toHaveCount(0);
  await expect.poll(() => sessionCount(page)).toBe(0);
  await expect.poll(() => processesMentioning('^sleep 41$')).toEqual([]);
});

test('quitting with a running job asks first, then ends the shell and all it started before exiting @smoke', async () => {
  const { app, window: page } = launched;
  await typeInTerminal(page, 'nohup sleep 38 >/dev/null 2>&1 & echo shell-pid-$$; sleep 37');
  const shell = Number((await waitForTerminal(page, /shell-pid-(\d+)/))[1]);
  await expect.poll(() => processesMentioning('^sleep 3[78]$').length).toBe(2);
  const sleepers = processesMentioning('^sleep 3[78]$');

  await answerConfirmations(app, 1);
  await app.evaluate(({ app: electronApp }) => {
    electronApp.quit();
  });
  await expect.poll(() => askedConfirmations(app)).toEqual(['Quit with sleep running?']);
  expect(await sessionCount(page)).toBe(1);

  await quitApp(launched);
  await expect.poll(() => isProcessAlive(shell)).toBe(false);
  // nohup ignores the hangup, so only an explicit end stops it.
  for (const sleeper of sleepers) expect(isProcessAlive(sleeper)).toBe(false);
});
