import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from '@playwright/test';
import {
  evaluateInPreview,
  previewVisible,
  processesMentioning,
  showPreviewTab,
  waitForPreview,
} from './preview-helpers';
import { killSessions, testShellEnv, typeInTerminal, waitForTerminal } from './terminal-helpers';
import { launchWorkspace, nodeCommand, viteCommand } from './workspace';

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
    await expect(page.getByRole('textbox', { name: 'Address' })).toHaveValue(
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

test('an empty error page says what answered instead of showing white', async () => {
  // Answers on PORT as a storage emulator does: 403 and nothing else.
  const server = `require('http').createServer((q, s) => { s.statusCode = 403; s.end(); }).listen(process.env.PORT, '127.0.0.1')`;
  const launched = await launchWorkspace(testShellEnv, {
    repo: { recipe: { run: nodeCommand(server) } },
    approve: true,
  });
  try {
    await showPreviewTab(launched.window);
    const alert = launched.window
      .getByRole('region', { name: 'Workspace panel' })
      .getByRole('alert');
    await expect(alert).toContainText(/answered 403 Forbidden with an empty page/, {
      timeout: 30_000,
    });
    await alert.getByRole('button', { name: 'Show logs' }).click();
    await expect(launched.window.getByRole('button', { name: 'Show page' })).toBeVisible();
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
    // On macOS an app stays open with no windows, as the platform expects; Quit ends it there.
    await launched.app.evaluate(({ app, BrowserWindow }) => {
      setImmediate(() => {
        BrowserWindow.getAllWindows()[0]?.close();
        if (process.platform === 'darwin') {
          setImmediate(() => {
            app.quit();
          });
        }
      });
    });
    expect(await exited).toEqual([0, null]);
  } finally {
    await launched.close();
  }
});

test('a server started in a workspace terminal is offered in the browser, and no other program is', async () => {
  // Listening outside the workspace, as another program on the machine would.
  const outside = createServer((_request, response) => response.end('outside'));
  outside.listen(0, '127.0.0.1');
  await once(outside, 'listening');
  const outsidePort = (outside.address() as AddressInfo).port;
  const launched = await launchWorkspace(testShellEnv);
  try {
    const { window: page } = launched;
    await typeInTerminal(
      page,
      nodeCommand(
        `const s = require('http').createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end('<h1 id=hand>by hand</h1>'); }); s.listen(0, '127.0.0.1', () => console.log('listening on ' + s.address().port))`,
      ),
    );
    const [, port] = await waitForTerminal(page, /listening on (\d+)/);
    await page.getByRole('tab', { name: /^Browser/ }).click();
    const servers = page.getByRole('region', { name: 'Servers in this workspace' });
    const server = servers.getByRole('button', { name: new RegExp(`localhost:${port}`) });
    await expect(server).toBeVisible({ timeout: 10_000 });
    await expect(
      servers.getByRole('button', { name: new RegExp(`:${outsidePort}\\b`) }),
    ).toHaveCount(0);

    await server.click();
    await expect(page.getByRole('textbox', { name: 'Address' })).toHaveValue(`localhost:${port}`);
    await waitForPreview(page);
    await expect
      .poll(() => evaluateInPreview(launched.app, `document.querySelector('#hand')?.textContent`))
      .toBe('by hand');
  } finally {
    await killSessions(launched.window);
    await launched.close();
    outside.close();
  }
});

test('a server started by hand previews from the address bar, with history, and nothing else loads', async () => {
  const server = createServer((request, response) => {
    response.setHeader('content-type', 'text/html');
    response.end(`<title>${request.url}</title><h1 id="path">${request.url}</h1>`);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  // No recipe: nothing of Disnodo's runs, and the address alone shows the page.
  const launched = await launchWorkspace(testShellEnv);
  try {
    const { app, window: page } = launched;
    await page.getByRole('tab', { name: /^Browser/ }).click();
    const address = page.getByRole('textbox', { name: 'Address' });
    await address.fill(String(port));
    await address.press('Enter');
    await expect(address).toHaveValue(`localhost:${port}`);
    await expect.poll(() => previewVisible(app)).toBe(true);
    await waitForPreview(page);
    await expect
      .poll(() => evaluateInPreview(app, `document.querySelector('#path')?.textContent`))
      .toBe('/');

    // As a click on a link would: Chromium skips history entries made without a gesture.
    await app.evaluate(async ({ webContents }) => {
      const preview = webContents
        .getAllWebContents()
        .find((contents) => contents.getURL().startsWith('http://localhost:'));
      await preview?.executeJavaScript(`location.href = '/second'`, true);
    });
    await expect(address).toHaveValue(`localhost:${port}/second`);
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(address).toHaveValue(`localhost:${port}`);
    await page.getByRole('button', { name: 'Forward', exact: true }).click();
    await expect(address).toHaveValue(`localhost:${port}/second`);

    // The page's errors show as a count, a repeat counted once, until the page loads again.
    await evaluateInPreview(
      app,
      `console.error('boom'); console.error('boom'); setTimeout(() => { throw new Error('kaboom'); }); true`,
    );
    const errors = page.getByRole('button', { name: /page errors?$/ });
    await expect(errors).toHaveAccessibleName('2 page errors');
    await page.getByRole('button', { name: 'Reload', exact: true }).click();
    await expect(errors).toHaveCount(0);

    // The field refuses what is not local, and so does the runtime whatever the window asks.
    await address.fill('example.com');
    await address.press('Enter');
    await expect(address).toHaveAttribute('aria-invalid', 'true');
    await expect(
      page.evaluate(() => window.disnodo.preview.open('https://example.com/')),
    ).rejects.toThrow();
    expect((await page.evaluate(() => window.disnodo.preview.state()))?.target).toBe(
      `http://localhost:${port}/`,
    );
  } finally {
    await launched.close();
    server.close();
  }
});
