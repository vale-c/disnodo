import { once } from 'node:events';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { launchApp, type LaunchedApp } from './launch';
import { processesMentioning } from './preview-helpers';
import { testShellEnv, typeInTerminal, waitForTerminal } from './terminal-helpers';

const mac = process.platform === 'darwin';
const chords = {
  palette: mac ? 'Meta+k' : 'Control+Shift+p',
  newTerminal: mac ? 'Meta+t' : 'Control+Shift+t',
  closeTerminal: mac ? 'Meta+w' : 'Control+Shift+w',
  sidebar: mac ? 'Meta+b' : 'Control+Shift+b',
  nextTerminal: 'Control+Tab',
};

let launched: LaunchedApp;

test.beforeEach(async () => {
  launched = await launchApp({ ...testShellEnv, DISNODO_PREVIEW_FIXTURE: '/nonexistent' });
  await launched.window.locator('[data-testid="terminal"]:visible textarea').waitFor();
});

test.afterEach(async () => {
  await launched.close();
});

const sessionCount = (page: Page) =>
  page.evaluate(() => window.disnodo.terminal.list().then((list) => list.length));
const terminalItems = (page: Page) => page.getByRole('navigation').getByRole('listitem');
const activeIndex = (page: Page) =>
  terminalItems(page).evaluateAll((items) =>
    items.findIndex((item) => item.querySelector('[aria-current="true"]')),
  );

/** Answers every confirmation dialog with button `response` and records what was asked. */
const answerConfirmations = (app: ElectronApplication, response: number) =>
  app.evaluate(({ dialog }, answer) => {
    const asked: string[] = [];
    const stub = (...args: unknown[]) => {
      const options = args.at(-1) as Electron.MessageBoxOptions;
      asked.push(options.message);
      return Promise.resolve({ response: answer, checkboxChecked: false });
    };
    dialog.showMessageBox = stub;
    (globalThis as { asked?: string[] }).asked = asked;
  }, response);
const askedConfirmations = (app: ElectronApplication) =>
  app.evaluate(() => (globalThis as { asked?: string[] }).asked ?? []);

/** Whether keyboard focus is in the visible terminal. */
const terminalFocused = (page: Page) =>
  page.evaluate(
    () => document.activeElement?.closest('[data-testid="terminal"]')?.checkVisibility() ?? false,
  );

test('keyboard shortcuts open, switch and close terminals', async () => {
  const page = launched.window;
  await page.keyboard.press(chords.newTerminal);
  await expect(terminalItems(page)).toHaveCount(2);
  await expect.poll(() => activeIndex(page)).toBe(1);
  await expect.poll(() => terminalFocused(page)).toBe(true);

  await page.keyboard.press(chords.nextTerminal);
  await expect.poll(() => activeIndex(page)).toBe(0);
  await expect.poll(() => terminalFocused(page)).toBe(true);
  await page.keyboard.press(chords.nextTerminal);
  await expect.poll(() => activeIndex(page)).toBe(1);

  // An idle shell closes without asking.
  await page.keyboard.press(chords.closeTerminal);
  await expect(terminalItems(page)).toHaveCount(1);
  expect(await sessionCount(page)).toBe(1);
  await expect.poll(() => terminalFocused(page)).toBe(true);
});

test('the command palette runs a command and returns focus to the terminal', async () => {
  const page = launched.window;
  await page.keyboard.press(chords.palette);
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(palette).toBeVisible();
  await expect(palette.getByRole('combobox')).toBeFocused();

  await page.keyboard.type('new term');
  await expect(palette.getByRole('option').first()).toHaveText(/New terminal/);
  await page.keyboard.press('Enter');
  await expect(palette).toBeHidden();
  await expect(terminalItems(page)).toHaveCount(2);
  await expect.poll(() => terminalFocused(page)).toBe(true);

  await page.keyboard.press(chords.palette);
  await page.keyboard.type('zzzz');
  await expect(palette.getByText('No matching commands')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(palette).toBeHidden();
  await expect.poll(() => terminalFocused(page)).toBe(true);
});

test('closing a terminal with a running job asks first', async () => {
  const { app, window: page } = launched;
  await typeInTerminal(page, 'sleep 30');
  await answerConfirmations(app, 1);
  await page.keyboard.press(chords.closeTerminal);
  await expect.poll(() => askedConfirmations(app)).toEqual(['Close the terminal running sleep?']);
  expect(await sessionCount(page)).toBe(1);

  await answerConfirmations(app, 0);
  await page.keyboard.press(chords.closeTerminal);
  await expect.poll(() => sessionCount(page)).toBe(0);
  await expect(page.getByText('No terminals open')).toBeVisible();
});

test('the sidebar collapses and comes back from the keyboard', async () => {
  const page = launched.window;
  const sidebar = page.getByRole('complementary');
  await expect(sidebar).toBeVisible();
  await page.keyboard.press(chords.sidebar);
  await expect(page.getByRole('button', { name: 'Show sidebar' })).toBeVisible();
  await expect.poll(() => sidebar.evaluate((element) => element.clientWidth)).toBe(0);
  await expect.poll(() => terminalFocused(page)).toBe(true);
  await typeInTerminal(page, 'echo still-$((20 + 22))');
  await waitForTerminal(page, /still-42/);

  await page.keyboard.press(chords.sidebar);
  await expect.poll(() => sidebar.evaluate((element) => element.clientWidth)).toBeGreaterThan(150);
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
