import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { createAgentShim } from './agent-shim';
import { typeInTerminal, waitForTerminal } from './terminal-helpers';
import { launchWorkspace, openTerminal } from './workspace';

const sessions = (page: Page) =>
  page.getByRole('list', { name: 'Fixture work sessions' }).getByRole('listitem');
const newTerminalChord = process.platform === 'darwin' ? 'Meta+T' : 'Control+Shift+T';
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

/**
 * Stands in for the desktop at the runtime's boundary: whether the window has focus, the
 * notifications it shows, and every call that would bring the window up.
 */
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
  const shim = await createAgentShim();
  const launched = await launchWorkspace(shim.env, { terminal: false });
  try {
    const { app, window: page } = launched;
    await openTerminal(page, 'Claude Code');
    await waitForTerminal(page, /status protocol supported/);
    await spyOnDesktop(app);

    // The developer is here: the sidebar says it, and the desktop stays quiet.
    await typeInTerminal(page, 'state=blocked:kind=permission:app=fixture');
    await expect(workspaceRow(page)).toHaveAttribute('data-needs', 'blocked');
    await page.waitForTimeout(2_000);
    expect((await desktop(app)).shown).toEqual([]);

    // Elsewhere, with another terminal in front: the finished turn is news, told once.
    await setFocused(app, false);
    await typeInTerminal(page, 'after 1500 state=done');
    await page.keyboard.press(newTerminalChord);
    await expect(sessions(page)).toHaveCount(2);
    await expect
      .poll(async () => (await desktop(app)).shown)
      .toEqual([{ title: 'Fixture work', body: 'Claude Code finished: turn ended' }]);
    await page.waitForTimeout(1_500);
    const told = await desktop(app);
    expect(told.shown).toHaveLength(1);
    expect(told.raised).toEqual([]);
    // Nothing moved: the terminal the developer opened is still the one in front.
    await expect(sessions(page).nth(1).locator('button[aria-current="true"]')).toBeVisible();
    await expect(workspaceRow(page)).toHaveAttribute('data-needs', 'ready');

    // The developer's click brings the window up on the agent's terminal.
    await app.evaluate(() => {
      (globalThis as unknown as { spy: Spy }).spy.shown[0]?.emit('click');
    });
    await expect(sessions(page).first().locator('button[aria-current="true"]')).toBeVisible();
    expect((await desktop(app)).raised).toContain('focus');

    await typeInTerminal(page, 'quit');
    await waitForTerminal(page, /bye/);
  } finally {
    await launched.close();
    await shim.remove();
  }
});
