import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from '@playwright/test';
import {
  evaluateInPreview,
  previewVisible,
  showPreviewTab,
  waitForPreview,
} from './preview-helpers';
import { processesMentioning } from './processes';
import { typeInTerminal, waitForTerminal } from './ui';
import { launchWorkspace, nodeCommand, viteCommand } from './workspace';

/** A workspace whose approved recipe serves the preview fixture, through a command only the login shell finds. */
const launchPreview = (mode = 'development') =>
  launchWorkspace(
    {},
    {
      repo: { app: true, recipe: { run: 'fixture-serve' } },
      approve: true,
      agents: { commands: { 'fixture-serve': viteCommand({ mode }) } },
    },
  );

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
  const launched = await launchWorkspace(
    {},
    {
      repo: { recipe: { run: nodeCommand(server) } },
      approve: true,
    },
  );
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

test('closing the window with the preview open quits cleanly and stops the server', async () => {
  const mode = `e2e-close-${process.pid}`;
  const launched = await launchPreview(mode);
  try {
    await waitForPreview(launched.window);
    expect(processesMentioning(mode).length).toBeGreaterThan(0);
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
    await expect.poll(() => processesMentioning(mode), { timeout: 15_000 }).toEqual([]);
  } finally {
    await launched.close();
  }
});

test('a server started in the workspace is offered, any local one loads from the address bar with history, and nothing else loads', async () => {
  // Outside the workspace, as another program on the machine.
  const outside = createServer((request, response) => {
    response.setHeader('content-type', 'text/html');
    response.end(`<title>${request.url}</title><h1 id="path">${request.url}</h1>`);
  });
  outside.listen(0, '127.0.0.1');
  await once(outside, 'listening');
  const { port: outsidePort } = outside.address() as AddressInfo;
  const launched = await launchWorkspace();
  try {
    const { app, window: page } = launched;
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
    const address = page.getByRole('textbox', { name: 'Address' });
    await expect(address).toHaveValue(`localhost:${port}`);
    await waitForPreview(page);
    await expect
      .poll(() => evaluateInPreview(app, `document.querySelector('#hand')?.textContent`))
      .toBe('by hand');

    await address.fill(String(outsidePort));
    await address.press('Enter');
    await expect(address).toHaveValue(`localhost:${outsidePort}`);
    await expect.poll(() => previewVisible(app)).toBe(true);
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
    await expect(address).toHaveValue(`localhost:${outsidePort}/second`);
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(address).toHaveValue(`localhost:${outsidePort}`);
    await page.getByRole('button', { name: 'Forward', exact: true }).click();
    await expect(address).toHaveValue(`localhost:${outsidePort}/second`);

    // A repeated error counts once, until the page loads again.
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
      `http://localhost:${outsidePort}/`,
    );
  } finally {
    await launched.close();
    outside.close();
  }
});
