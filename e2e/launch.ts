import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import electronPath from 'electron';

export interface LaunchedApp {
  readonly app: ElectronApplication;
  readonly window: Page;
  readonly userDataDir: string;
  close(): Promise<void>;
}

/**
 * Launches the built app (`pnpm build`), or a packaged app's `executable`,
 * with isolated user data. Runs on Chromium's headless Ozone platform unless
 * DISNODO_E2E_HEADED=1, so the functional suite never opens windows on the
 * developer's desktop.
 */
export async function launchApp(
  env: Record<string, string> = {},
  chromiumArgs: readonly string[] = [],
  executable?: string,
): Promise<LaunchedApp> {
  const userDataDir = await mkdtemp(join(tmpdir(), 'disnodo-e2e-'));
  const headed = process.env['DISNODO_E2E_HEADED'] === '1';
  const app = await _electron.launch({
    executablePath: executable ?? (electronPath as unknown as string),
    // Headless Ozone reports an 800x600 screen unless told otherwise.
    args: [
      ...(executable ? [] : ['.']),
      ...(headed ? [] : ['--ozone-platform=headless', '--ozone-override-screen-size=1600,1000']),
      ...chromiumArgs,
    ],
    env: { ...process.env, ...env, DISNODO_USER_DATA_DIR: userDataDir },
  });
  // Captured now: Playwright stops answering app.process() once the app has exited.
  const child = app.process();
  // Main-process console output, attached to the test report for diagnosis.
  const mainLog: string[] = [];
  app.on('console', (message) => mainLog.push(`[${message.type()}] ${message.text()}`));
  if (!headed) {
    // Headless Electron aborts (SIGTRAP) on a native message box. A dialog no
    // test answered is logged and accepted instead, and close() reports it.
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = (...args: unknown[]) => {
        const options = args.at(-1) as Electron.MessageBoxOptions;
        console.error(`unexpected dialog: ${options.message}`);
        return Promise.resolve({ response: 0, checkboxChecked: false });
      };
    });
  }
  const window = await app.firstWindow();
  await window.waitForLoadState('domcontentloaded');
  return {
    app,
    window,
    userDataDir,
    async close() {
      const running = child.exitCode === null && child.signalCode === null;
      if (running) await app.close();
      if (mainLog.length > 0) {
        await test.info().attach('main-process.log', { body: mainLog.join('\n') });
      }
      await rm(userDataDir, { recursive: true, force: true });
      // A crash during teardown must fail the test, not hide behind a green run.
      expect({ code: child.exitCode, signal: child.signalCode }).toEqual({ code: 0, signal: null });
      expect(mainLog.filter((line) => line.includes('unexpected dialog'))).toEqual([]);
    },
  };
}
