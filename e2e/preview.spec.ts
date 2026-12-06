import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launchApp } from './launch';
import {
  copyFixture,
  evaluateInPreview,
  previewVisible,
  processesMentioning,
  waitForPreview,
} from './preview-helpers';
import { testShellEnv } from './terminal-helpers';

test('the preview shows the running page with no privileges', async () => {
  const fixture = await copyFixture();
  const launched = await launchApp({ ...testShellEnv, DISNODO_PREVIEW_FIXTURE: fixture.root });
  try {
    const { app, window: page } = launched;
    const state = await waitForPreview(page);
    await expect(page.getByRole('region', { name: 'Preview' })).toContainText(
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
    await fixture.remove();
  }
});

test('the preview reloads on demand and hot-updates without reloading', async () => {
  const fixture = await copyFixture();
  const launched = await launchApp({ ...testShellEnv, DISNODO_PREVIEW_FIXTURE: fixture.root });
  try {
    const { app, window: page } = launched;
    await waitForPreview(page);
    const loadedAt = () => evaluateInPreview<number>(app, 'window.__fixtureLoadedAt');
    const first = await loadedAt();

    await page.getByRole('button', { name: 'Reload preview' }).click();
    await expect.poll(loadedAt).not.toBe(first);
    const second = await loadedAt();

    await page.locator('[data-testid="terminal"]:visible textarea').focus();
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+r' : 'Control+Shift+r');
    await expect.poll(loadedAt).not.toBe(second);
    const third = await loadedAt();

    const messageFile = join(fixture.root, 'message.js');
    const source = await readFile(messageFile, 'utf8');
    await writeFile(messageFile, source.replace('Hello from the preview fixture', 'Hot update'));
    await expect
      .poll(() => evaluateInPreview(app, `document.querySelector('#message').textContent`))
      .toBe('Hot update');
    expect(await loadedAt()).toBe(third);
  } finally {
    await launched.close();
    await fixture.remove();
  }
});

test('the command palette swaps the preview for a still image while open', async () => {
  const fixture = await copyFixture();
  const launched = await launchApp({ ...testShellEnv, DISNODO_PREVIEW_FIXTURE: fixture.root });
  try {
    const { app, window: page } = launched;
    await waitForPreview(page);
    await page.locator('[data-testid="terminal"]:visible textarea').focus();
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+Shift+p');
    await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeVisible();
    await expect.poll(() => previewVisible(app)).toBe(false);
    await expect(page.locator('[data-testid="preview-surface"] img')).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeHidden();
    await expect.poll(() => previewVisible(app)).toBe(true);
    await expect(page.locator('[data-testid="preview-surface"] img')).toHaveCount(0);
  } finally {
    await launched.close();
    await fixture.remove();
  }
});

test('application shortcuts work while the preview has focus', async () => {
  const fixture = await copyFixture();
  const launched = await launchApp({ ...testShellEnv, DISNODO_PREVIEW_FIXTURE: fixture.root });
  try {
    const { app, window: page } = launched;
    await waitForPreview(page);
    const darwin = process.platform === 'darwin';
    await app.evaluate(({ webContents }, mac) => {
      const preview = webContents
        .getAllWebContents()
        .find((contents) => contents.getURL().startsWith('http://127.0.0.1:'))!;
      preview.focus();
      preview.sendInputEvent({
        type: 'keyDown',
        keyCode: mac ? 'K' : 'P',
        modifiers: mac ? ['meta'] : ['control', 'shift'],
      });
    }, darwin);
    await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeVisible();
  } finally {
    await launched.close();
    await fixture.remove();
  }
});

for (const scale of [1, 1.5]) {
  test(`the native preview stays aligned with its pane at ${scale}x`, async () => {
    const fixture = await copyFixture();
    const launched = await launchApp({ ...testShellEnv, DISNODO_PREVIEW_FIXTURE: fixture.root }, [
      `--force-device-scale-factor=${scale}`,
    ]);
    try {
      const { app, window: page } = launched;
      await waitForPreview(page);
      const surface = page.getByTestId('preview-surface');
      const misalignment = async () => {
        const r = await surface.evaluate((element) => {
          const { x, y, width, height } = element.getBoundingClientRect();
          return { x, y, width, height };
        });
        const view = await app.evaluate(({ BrowserWindow }) => {
          const child = BrowserWindow.getAllWindows()[0]!.contentView.children[0]!;
          return child.getVisible() ? child.getBounds() : null;
        });
        if (!view) return Infinity;
        return Math.max(
          Math.abs(view.x - r.x),
          Math.abs(view.y - r.y),
          Math.abs(view.width - r.width),
          Math.abs(view.height - r.height),
        );
      };

      await expect.poll(misalignment).toBeLessThanOrEqual(1);
      await app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0]!.setSize(1100, 700);
      });
      await expect.poll(misalignment).toBeLessThanOrEqual(1);
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+b' : 'Control+Shift+b');
      await expect.poll(misalignment).toBeLessThanOrEqual(1);

      await page.getByRole('button', { name: 'Hide preview' }).click();
      await expect.poll(() => previewVisible(app)).toBe(false);
      await page.getByRole('button', { name: 'Show preview' }).click();
      await expect.poll(misalignment).toBeLessThanOrEqual(1);
    } finally {
      await launched.close();
      await fixture.remove();
    }
  });
}

test('the preview server stops when the app quits or dies', async () => {
  for (const ending of ['quit', 'kill'] as const) {
    const fixture = await copyFixture();
    const launched = await launchApp({ ...testShellEnv, DISNODO_PREVIEW_FIXTURE: fixture.root });
    try {
      await waitForPreview(launched.window);
      expect(processesMentioning(fixture.root).length).toBeGreaterThan(0);
      if (ending === 'quit') await launched.close();
      else process.kill(launched.app.process().pid!, 'SIGKILL');
      await expect.poll(() => processesMentioning(fixture.root), { timeout: 15_000 }).toEqual([]);
    } finally {
      await launched.close().catch(() => undefined);
      await fixture.remove();
    }
  }
});
