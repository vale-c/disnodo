import { expect, test } from '@playwright/test';
import { launchApp, type LaunchedApp } from './launch';

let launched: LaunchedApp;

test.beforeAll(async () => {
  launched = await launchApp();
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
    bridgeKeys: ['platform', 'terminal', 'preview', 'workspace', 'toggleDevTools', 'onCommand'],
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
});
