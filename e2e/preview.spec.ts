import { once } from 'node:events';
import { expect, test } from '@playwright/test';
import {
  evaluateInPreview,
  previewVisible,
  processesMentioning,
  waitForPreview,
} from './preview-helpers';
import { testShellEnv } from './terminal-helpers';
import { launchWorkspace, viteCommand } from './workspace';

/** A workspace whose approved recipe serves the preview fixture with Vite. */
const launchPreview = (mode = 'development') =>
  launchWorkspace(testShellEnv, {
    repo: { app: true, recipe: { run: viteCommand({ mode }) } },
    approve: true,
  });

test('the preview shows the running page with no privileges', async () => {
  const launched = await launchPreview();
  try {
    const { app, window: page } = launched;
    const state = await waitForPreview(page);
    await expect(page.getByRole('region', { name: 'Workspace panel' })).toContainText(
      new URL(state.url!).host,
    );
    expect(await previewVisible(app)).toBe(true);
    expect(await evaluateInPreview(app, `document.querySelector('#message').textContent`)).toBe(
      'Hello from the preview fixture',
    );

    const probe = await evaluateInPreview<Record<string, unknown>>(
      app,
      `(async () => ({
        bridge: typeof window.disnodo,
        require: typeof require,
        process: typeof process,
        popupBlocked: window.open('http://127.0.0.1:9/') === null,
        notifications: await Notification.requestPermission(),
        geolocation: (await navigator.permissions.query({ name: 'geolocation' })).state,
      }))()`,
    );
    expect(probe).toEqual({
      bridge: 'undefined',
      require: 'undefined',
      process: 'undefined',
      popupBlocked: true,
      notifications: 'denied',
      geolocation: 'denied',
    });

    // Navigation away from the service's origin is refused.
    await evaluateInPreview(app, `location.href = 'http://127.0.0.1:9/'; true`);
    await page.waitForTimeout(500);
    expect((await page.evaluate(() => window.disnodo.preview.state()))?.url).toBe(state.url);
  } finally {
    await launched.close();
  }
});

test('the preview server stops when the app quits or dies', async () => {
  for (const ending of ['quit', 'kill'] as const) {
    const mode = `e2e-${ending}-${process.pid}`;
    const launched = await launchPreview(mode);
    try {
      await waitForPreview(launched.window);
      expect(processesMentioning(mode).length).toBeGreaterThan(0);
      if (ending === 'quit') await launched.close();
      else process.kill(launched.app.process().pid!, 'SIGKILL');
      await expect.poll(() => processesMentioning(mode), { timeout: 15_000 }).toEqual([]);
    } finally {
      await launched.close().catch(() => undefined);
    }
  }
});

test('closing the window with the preview open quits cleanly', async () => {
  const launched = await launchPreview();
  try {
    await waitForPreview(launched.window);
    const child = launched.app.process();
    const exited = once(child, 'exit');
    // Deferred, so the evaluation returns before the app starts exiting.
    await launched.app.evaluate(({ BrowserWindow }) => {
      setImmediate(() => {
        BrowserWindow.getAllWindows()[0]?.close();
      });
    });
    expect(await exited).toEqual([0, null]);
  } finally {
    await launched.close();
  }
});
