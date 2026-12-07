import { mkdir, mkdtemp, rm } from 'node:fs/promises';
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

/** The addresses the app handed to the default browser, in order. */
export function openedInBrowser(app: ElectronApplication): Promise<string[]> {
  return app.evaluate(() => (globalThis as { openedInBrowser?: string[] }).openedInBrowser ?? []);
}

export interface LaunchOptions {
  readonly chromiumArgs?: readonly string[];
  /** A packaged app's executable instead of the built app. */
  readonly executable?: string;
  /** Reuses the state of an earlier launch, which then must have kept it. */
  readonly userDataDir?: string;
  /** Keeps the state on close, for a relaunch. */
  readonly keepUserData?: boolean;
}

/**
 * Launches the built app (`pnpm build`), or a packaged app's `executable`,
 * with isolated user data and workspaces. Runs on Chromium's headless Ozone
 * platform unless DISNODO_E2E_HEADED=1, so the functional suite never opens
 * windows on the developer's desktop.
 */
export async function launchApp(
  env: Record<string, string> = {},
  { chromiumArgs = [], executable, keepUserData = false, ...options }: LaunchOptions = {},
): Promise<LaunchedApp> {
  const userDataDir = options.userDataDir ?? (await mkdtemp(join(tmpdir(), 'disnodo-e2e-')));
  const workspacesDir = join(userDataDir, 'workspaces');
  await mkdir(workspacesDir, { recursive: true });
  const headed = process.env['DISNODO_E2E_HEADED'] === '1';
  const app = await _electron.launch({
    executablePath: executable ?? (electronPath as unknown as string),
    // Headless Ozone reports an 800x600 screen unless told otherwise.
    args: [
      ...(executable ? [] : ['.']),
      ...(headed ? [] : ['--ozone-platform=headless', '--ozone-override-screen-size=1600,1000']),
      ...chromiumArgs,
    ],
    env: {
      ...process.env,
      ...env,
      DISNODO_USER_DATA_DIR: userDataDir,
      DISNODO_WORKSPACES_DIR: env['DISNODO_WORKSPACES_DIR'] ?? workspacesDir,
    },
  });
  // Captured now: Playwright stops answering app.process() once the app has exited.
  const child = app.process();
  // Main-process console output, attached to the test report for diagnosis.
  const mainLog: string[] = [];
  app.on('console', (message) => mainLog.push(`[${message.type()}] ${message.text()}`));
  // No test reaches the developer's own browser. What the app hands over is recorded instead.
  await app.evaluate(({ shell }) => {
    const opened: string[] = [];
    (globalThis as { openedInBrowser?: string[] }).openedInBrowser = opened;
    shell.openExternal = (url: string) => {
      opened.push(url);
      return Promise.resolve();
    };
  });
  if (!headed) {
    // Headless Electron aborts (SIGTRAP) on a native message box. A dialog no
    // test answered is logged and accepted instead, and close() reports it.
    // Electron reports an uncaught exception in the main process through an
    // error box, so that is logged too, with its stack.
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = (...args: unknown[]) => {
        const options = args.at(-1) as Electron.MessageBoxOptions;
        console.error(`unexpected dialog: ${options.message}`);
        return Promise.resolve({ response: 0, checkboxChecked: false });
      };
      dialog.showErrorBox = (title: string, content: string) => {
        console.error(`unexpected dialog: ${title}\n${content}`);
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
      if (!keepUserData) await rm(userDataDir, { recursive: true, force: true });
      // A crash during teardown must fail the test, not hide behind a green run.
      expect({ code: child.exitCode, signal: child.signalCode }).toEqual({ code: 0, signal: null });
      expect(mainLog.filter((line) => line.includes('unexpected dialog'))).toEqual([]);
    },
  };
}
