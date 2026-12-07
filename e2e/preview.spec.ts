import { once } from 'node:events';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';
import { expect, test, type ElectronApplication } from '@playwright/test';
import {
  evaluateInPreview,
  previewVisible,
  processesMentioning,
  waitForPreview,
} from './preview-helpers';
import { testShellEnv } from './terminal-helpers';
import { rowOf } from './sidebar-helpers';
import { createWorkspace, launchWorkspace, viteCommand } from './workspace';

/** A workspace whose approved recipe serves the preview fixture with Vite. */
const launchPreview = ({
  chromiumArgs = [] as string[],
  mode = 'development',
  prepare = undefined as ((root: string) => Promise<void>) | undefined,
} = {}) =>
  launchWorkspace(testShellEnv, {
    repo: { app: true, recipe: { run: viteCommand({ mode }) }, prepare },
    approve: true,
    chromiumArgs,
  });

test('the preview shows the running page with no privileges', async () => {
  const launched = await launchPreview();
  try {
    const { app, window: page } = launched;
    const state = await waitForPreview(page);
    await expect(page.getByRole('region', { name: 'Run' })).toContainText(new URL(state.url!).host);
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

test('the preview reloads on demand and hot-updates without reloading', async () => {
  const launched = await launchPreview();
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

    const messageFile = join(launched.worktree, 'message.js');
    const source = await readFile(messageFile, 'utf8');
    await writeFile(messageFile, source.replace('Hello from the preview fixture', 'Hot update'));
    await expect
      .poll(() => evaluateInPreview(app, `document.querySelector('#message').textContent`))
      .toBe('Hot update');
    expect(await loadedAt()).toBe(third);
  } finally {
    await launched.close();
  }
});

test('the command palette swaps the preview for a still image while open', async () => {
  const launched = await launchPreview();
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
  }
});

test('application shortcuts work while the preview has focus', async () => {
  const launched = await launchPreview();
  try {
    const { app, window: page } = launched;
    await waitForPreview(page);
    const darwin = process.platform === 'darwin';
    await app.evaluate(({ webContents }, mac) => {
      const preview = webContents
        .getAllWebContents()
        .find((contents) => contents.getURL().startsWith('http://localhost:'))!;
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
  }
});

test('a slot key reaches its workspace while the preview has focus', async () => {
  const launched = await launchPreview();
  try {
    const { app, window: page, project } = launched;
    await waitForPreview(page);
    await createWorkspace(page, project, 'Second');
    await expect(rowOf(page, 'Second')).toHaveAttribute('data-slot', '2');
    await expect(rowOf(page, 'Fixture work')).toHaveAttribute('aria-current', 'true');
    const press = (digit: string) =>
      app.evaluate(
        ({ webContents }, { key, mac }) => {
          const preview = webContents
            .getAllWebContents()
            .find((contents) => contents.getURL().startsWith('http://localhost:'))!;
          preview.focus();
          preview.sendInputEvent({
            type: 'keyDown',
            keyCode: key,
            modifiers: mac ? ['meta'] : ['alt'],
          });
        },
        { key: digit, mac: process.platform === 'darwin' },
      );
    await press('9');
    await page.waitForTimeout(300);
    await expect(rowOf(page, 'Fixture work')).toHaveAttribute('aria-current', 'true');
    await press('2');
    await expect(rowOf(page, 'Second')).toHaveAttribute('aria-current', 'true');
    await expect(rowOf(page, 'Fixture work')).not.toHaveAttribute('aria-current');
  } finally {
    await launched.close();
  }
});

for (const scale of [1, 1.5]) {
  test(`the native preview stays aligned with its pane at ${scale}x`, async () => {
    const launched = await launchPreview({
      chromiumArgs: [`--force-device-scale-factor=${scale}`],
    });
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

      await page.getByRole('button', { name: 'Hide run pane' }).click();
      await expect.poll(() => previewVisible(app)).toBe(false);
      await page.getByRole('button', { name: 'Show run pane' }).click();
      await expect.poll(misalignment).toBeLessThanOrEqual(1);
    } finally {
      await launched.close();
    }
  });
}

test('the preview server stops when the app quits or dies', async () => {
  for (const ending of ['quit', 'kill'] as const) {
    const mode = `e2e-${ending}-${process.pid}`;
    const launched = await launchPreview({ mode });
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

test('frames inside the preview follow redirects to other local services', async () => {
  const side = createServer((request, response) => {
    if (request.url === '/redirect') {
      response.writeHead(302, { Location: `http://localhost:${portOf(side)}/final` });
    } else {
      response.writeHead(200, { 'content-type': 'text/html' });
    }
    response.end(request.url === '/final' ? 'final' : '');
  });
  await new Promise<void>((resolve) => side.listen(0, '127.0.0.1', resolve));
  const launched = await launchPreview({
    prepare: async (root) => {
      const html = join(root, 'index.html');
      await writeFile(
        html,
        (await readFile(html, 'utf8')).replace(
          '</body>',
          `<iframe src="http://127.0.0.1:${portOf(side)}/redirect"></iframe></body>`,
        ),
      );
    },
  });
  try {
    await waitForPreview(launched.window);
    await expect
      .poll(() => frameUrls(launched.app))
      .toEqual([`http://localhost:${portOf(side)}/final`]);
  } finally {
    await launched.close();
    side.close();
  }
});

test('a crashed preview says so and loads again on request', async () => {
  const launched = await launchPreview();
  try {
    const { app, window: page } = launched;
    await waitForPreview(page);
    // forcefullyCrashRenderer is a no-op here; killing the renderer process is a real crash.
    const rendererPid = await app.evaluate(
      ({ webContents }) =>
        webContents
          .getAllWebContents()
          .find((contents) => contents.getURL().startsWith('http://localhost:'))
          ?.getOSProcessId() ?? 0,
    );
    expect(rendererPid).toBeGreaterThan(0);
    process.kill(rendererPid, 'SIGKILL');
    const preview = page.getByRole('region', { name: 'Run' });
    await expect(preview).toContainText('The page stopped unexpectedly');
    await preview.getByRole('button', { name: 'Try again' }).click();
    const state = await waitForPreview(page);
    expect(state.error).toBeNull();
    expect(await evaluateInPreview(app, `document.querySelector('#message').textContent`)).toBe(
      'Hello from the preview fixture',
    );
  } finally {
    await launched.close();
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

function portOf(server: Server): number {
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('Server is not listening');
  return address.port;
}

function frameUrls(app: ElectronApplication): Promise<string[]> {
  return app.evaluate(({ webContents }) =>
    (
      webContents
        .getAllWebContents()
        .find((contents) => contents.getURL().startsWith('http://localhost:'))
        ?.mainFrame.frames.map((frame) => frame.url) ?? []
    ).filter((url) => !url.startsWith('about:')),
  );
}
