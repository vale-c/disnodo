import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { chords } from './keys';
import { typeInTerminal } from './ui';
import { launchWorkspace } from './workspace';

const sessions = (page: Page) =>
  page.getByRole('list', { name: 'Fixture work terminals' }).getByRole('listitem');
const workspaceRow = (page: Page) =>
  page
    .getByRole('navigation')
    .getByRole('button', { name: /Fixture work/ })
    .first();

interface Spy {
  focused: boolean;
  shown: Electron.Notification[];
  raised: string[];
}

async function spyOnDesktop(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ BrowserWindow, Notification }) => {
    const spy: Spy = { focused: true, shown: [], raised: [] };
    (globalThis as { spy?: Spy }).spy = spy;
    const [window] = BrowserWindow.getAllWindows();
    if (!window) throw new Error('No window');
    window.isFocused = () => spy.focused;
    for (const method of ['focus', 'show', 'restore', 'moveTop'] as const) {
      const original = window[method].bind(window);
      window[method] = () => {
        spy.raised.push(method);
        original();
      };
    }
    Notification.isSupported = () => true;
    Notification.prototype.show = function (this: Electron.Notification) {
      spy.shown.push(this);
    };
  });
}

const setFocused = (app: ElectronApplication, focused: boolean) =>
  app.evaluate((_electron, value) => {
    (globalThis as unknown as { spy: Spy }).spy.focused = value;
  }, focused);

const desktop = (app: ElectronApplication) =>
  app.evaluate(() => {
    const { shown, raised } = (globalThis as unknown as { spy: Spy }).spy;
    return { shown: shown.map(({ title, body }) => ({ title, body })), raised: [...raised] };
  });

test('an agent that finishes while the window is elsewhere notifies once, and only a click opens it', async () => {
  const launched = await launchWorkspace({}, { session: 'Claude Code' });
  try {
    const { app, window: page } = launched;
    await spyOnDesktop(app);

    await typeInTerminal(page, 'state=blocked:kind=permission:app=fixture');
    await expect(workspaceRow(page)).toHaveAttribute('data-needs', 'blocked');
    await page.waitForTimeout(2_000);
    expect((await desktop(app)).shown).toEqual([]);

    await setFocused(app, false);
    await typeInTerminal(page, 'after 1500 state=done');
    await page.keyboard.press(chords.newTerminal);
    await expect(sessions(page)).toHaveCount(2);
    await expect
      .poll(async () => (await desktop(app)).shown)
      .toEqual([{ title: 'Fixture work', body: 'Claude Code finished: turn ended' }]);
    await page.waitForTimeout(1_500);
    const told = await desktop(app);
    expect(told.shown).toHaveLength(1);
    expect(told.raised).toEqual([]);
    await expect(sessions(page).nth(1).locator('button[aria-current="true"]')).toBeVisible();
    await expect(workspaceRow(page)).toHaveAttribute('data-needs', 'ready');

    await app.evaluate(() => {
      (globalThis as unknown as { spy: Spy }).spy.shown[0]?.emit('click');
    });
    await expect(sessions(page).first().locator('button[aria-current="true"]')).toBeVisible();
    expect((await desktop(app)).raised).toContain('focus');
    await expect(workspaceRow(page)).toHaveAttribute('data-needs', 'none');
  } finally {
    await launched.close();
  }
});
