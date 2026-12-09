import { expect, test } from '@playwright/test';
import { openedInBrowser } from './launch';
import { launchWorkspace, type LaunchedWorkspace } from './workspace';
import { testShellEnv, waitForTerminal } from './terminal-helpers';

let launched: LaunchedWorkspace;

test.beforeAll(async () => {
  launched = await launchWorkspace(testShellEnv);
});

test.afterAll(async () => {
  await launched.close();
});

test('renderer is served from the app scheme with no Node access', async () => {
  const { window: page } = launched;
  expect(page.url()).toBe('app://disnodo/index.html');
  const exposure = await page.evaluate(() => ({
    require: typeof (globalThis as Record<string, unknown>)['require'],
    process: typeof (globalThis as Record<string, unknown>)['process'],
    bridgeKeys: Object.keys(window.disnodo),
  }));
  expect(exposure).toEqual({
    require: 'undefined',
    process: 'undefined',
    bridgeKeys: [
      'platform',
      'terminal',
      'preview',
      'workspaces',
      'settings',
      'toggleDevTools',
      'quitAndStopAll',
      'openLink',
      'onCommand',
      'notify',
      'onNotificationClicked',
    ],
  });
});

test('content security policy blocks inline scripts', async () => {
  const { window: page } = launched;
  const result = await page.evaluate(async () => {
    const violation = new Promise<string>((resolve) => {
      document.addEventListener(
        'securitypolicyviolation',
        (e) => {
          resolve(e.violatedDirective);
        },
        {
          once: true,
        },
      );
    });
    const script = document.createElement('script');
    script.textContent = 'window.__inlineRan = true';
    document.head.append(script);
    return {
      directive: await violation,
      ran: (window as unknown as Record<string, unknown>)['__inlineRan'] === true,
    };
  });
  expect(result).toEqual({ directive: 'script-src-elem', ran: false });
});

test('new windows and foreign navigation are denied', async () => {
  const { app, window: page } = launched;
  // The prompt has streamed in, so the terminal is attached before navigating.
  await waitForTerminal(page, /\$/);
  const blocked = await page.evaluate(() => window.open('https://example.com') === null);
  expect(blocked).toBe(true);
  await page.evaluate(() => {
    location.href = 'https://example.com/';
  });
  await page.waitForTimeout(300);
  expect(page.url()).toBe('app://disnodo/index.html');
  const opened = await app.evaluate(({ BrowserWindow, webContents }) => ({
    windows: BrowserWindow.getAllWindows().length,
    foreign: webContents
      .getAllWebContents()
      .map((contents) => contents.getURL())
      .filter((url) => url.includes('example.com')),
  }));
  expect(opened).toEqual({ windows: 1, foreign: [] });

  // The refused navigation leaves the page, and its terminal streams, in place.
  // Playwright's input actions would wait on the cancelled navigation, so this
  // types through the bridge instead.
  await page.evaluate(async () => {
    const [session] = await window.disnodo.terminal.list();
    if (session) window.disnodo.terminal.input(session.id, 'echo still-streaming-$((40 + 2))\r');
  });
  await waitForTerminal(page, /still-streaming-42/);
});

test('only web addresses leave for the browser, and the window names no command', async () => {
  const { app, window: page, workspace } = launched;
  // Whatever the window sends, the runtime decides. Each of these can start a program.
  for (const address of [
    'file:///etc/passwd',
    'javascript:alert(1)',
    'vscode://file/etc/passwd',
    'smb://host/share',
    'mailto:someone@example.com',
    'data:text/html,<script>alert(1)</script>',
    '/usr/bin/true',
    '',
  ]) {
    expect(await page.evaluate((sent) => window.disnodo.openLink(sent), address), address).toEqual({
      ok: false,
      error: 'Disnodo opens only http and https links.',
    });
  }
  expect(await openedInBrowser(app)).toEqual([]);
  // What is handed over is the address as the runtime read it.
  expect(await page.evaluate(() => window.disnodo.openLink('https://example.com/a b'))).toEqual({
    ok: true,
    value: undefined,
  });
  expect(await openedInBrowser(app)).toEqual(['https://example.com/a%20b']);

  // An editor is one of a fixed list. A file or a command line is not a payload any handler reads.
  for (const editor of ['/bin/sh', 'sh -c id', 'code --wait', '../../bin/sh']) {
    await expect(
      page.evaluate(([id, named]) => window.disnodo.workspaces.openInEditor(id, named as never), [
        workspace.id,
        editor,
      ] as const),
      editor,
    ).rejects.toThrow();
    await expect(
      page.evaluate((named) => window.disnodo.workspaces.chooseEditor(named as never), editor),
      editor,
    ).rejects.toThrow();
  }
  // A workspace that serves no page has none to open, whatever the window holds.
  expect(await page.evaluate((id) => window.disnodo.workspaces.openPage(id), workspace.id)).toEqual(
    { ok: false, error: 'That workspace is not serving a page.' },
  );
  expect(await openedInBrowser(app)).toEqual(['https://example.com/a%20b']);
});
