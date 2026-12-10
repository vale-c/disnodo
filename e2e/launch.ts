import { once } from 'node:events';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import electronPath from 'electron';
import { killRuntimes } from './processes';

/** A bash that reads no dotfiles and keeps no history. */
export const testShellEnv = {
  SHELL: join(process.cwd(), 'e2e/fixtures/test-shell.sh'),
  HISTFILE: '/dev/null',
  // macOS's bash prints a notice about zsh at every start.
  BASH_SILENCE_DEPRECATION_WARNING: '1',
};

export interface LaunchedApp {
  readonly app: ElectronApplication;
  readonly window: Page;
  readonly userDataDir: string;
  /** Ends every session, closes the app, and fails on a crash or a dialog no test answered. */
  close(): Promise<void>;
}

export function openedInBrowser(app: ElectronApplication): Promise<string[]> {
  return app.evaluate(() => (globalThis as { openedInBrowser?: string[] }).openedInBrowser ?? []);
}

export interface LaunchOptions {
  readonly chromiumArgs?: readonly string[];
  /** A packaged app's executable instead of the built app. */
  readonly executable?: string;
  readonly userDataDir?: string;
  readonly keepUserData?: boolean;
}

/**
 * Launches the built app, or a packaged `executable`, with isolated user data and the test shell,
 * headless unless DISNODO_E2E_HEADED=1.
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
      ...testShellEnv,
      ...env,
      DISNODO_USER_DATA_DIR: userDataDir,
      DISNODO_WORKSPACES_DIR: env['DISNODO_WORKSPACES_DIR'] ?? workspacesDir,
    },
  });
  // Playwright stops answering app.process() once the app has exited.
  const child = app.process();
  const mainLog: string[] = [];
  app.on('console', (message) => mainLog.push(`[${message.type()}] ${message.text()}`));
  await app.evaluate(({ shell }) => {
    const opened: string[] = [];
    (globalThis as { openedInBrowser?: string[] }).openedInBrowser = opened;
    shell.openExternal = (url: string) => {
      opened.push(url);
      return Promise.resolve();
    };
  });
  if (!headed) {
    // Headless Electron aborts (SIGTRAP) on a native message box.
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
      if (child.exitCode === null && child.signalCode === null) {
        await killSessions(window);
        await app.close();
      }
      if (mainLog.length > 0) {
        await test.info().attach('main-process.log', { body: mainLog.join('\n') });
      }
      if (!keepUserData) await rm(userDataDir, { recursive: true, force: true });
      expect({ code: child.exitCode, signal: child.signalCode }).toEqual({ code: 0, signal: null });
      expect(mainLog.filter((line) => line.includes('unexpected dialog'))).toEqual([]);
    },
  };
}

/** Ends every session, so closing the window asks nothing. */
async function killSessions(page: Page): Promise<void> {
  await page
    .evaluate(async () => {
      const running = async () =>
        (await window.disnodo.terminal.list()).filter(({ status }) => status.kind === 'running');
      for (const { id } of await running()) await window.disnodo.terminal.kill(id);
      const deadline = Date.now() + 5_000;
      while ((await running()).length > 0 && Date.now() < deadline)
        await new Promise((resolve) => setTimeout(resolve, 20));
    })
    .catch(() => undefined);
}

/** Runs of the app on one user data folder, as a crash, a quit or an update leaves it. */
export function sameState(env: Record<string, string> = {}, options: LaunchOptions = {}) {
  const runs: LaunchedApp[] = [];
  let userDataDir = options.userDataDir;
  return {
    async launch(): Promise<LaunchedApp> {
      const run = await launchApp(env, {
        ...options,
        keepUserData: true,
        ...(userDataDir !== undefined && { userDataDir }),
      });
      userDataDir = run.userDataDir;
      runs.push(run);
      return run;
    },
    /** Closes every run, ends what is left of their runtime and deletes the folder. */
    async dispose(): Promise<void> {
      for (const run of runs) await run.close().catch(() => undefined);
      if (userDataDir === undefined) return;
      await killRuntimes(userDataDir);
      await rm(userDataDir, { recursive: true, force: true });
    },
  };
}

/** Answers every confirmation dialog with button `response` and records what was asked. */
export const answerConfirmations = (app: ElectronApplication, response: number) =>
  app.evaluate(({ dialog }, answer) => {
    const asked: string[] = [];
    dialog.showMessageBox = (...args: unknown[]) => {
      asked.push((args.at(-1) as Electron.MessageBoxOptions).message);
      return Promise.resolve({ response: answer, checkboxChecked: false });
    };
    (globalThis as { asked?: string[] }).asked = asked;
  }, response);
export const askedConfirmations = (app: ElectronApplication) =>
  app.evaluate(() => (globalThis as { asked?: string[] }).asked ?? []);

/**
 * Quits, or quits and stops every kept session, and expects a clean exit. A confirmation gets
 * button `answer`: 1 (Cancel) proves that none was asked.
 */
export async function quitApp(
  { app, window: page }: Pick<LaunchedApp, 'app' | 'window'>,
  { stopAll = false, answer = 0 } = {},
): Promise<void> {
  await answerConfirmations(app, answer);
  const exited = once(app.process(), 'exit');
  if (stopAll) {
    await page.evaluate(() => window.disnodo.quitAndStopAll());
  } else {
    // Deferred, so the evaluation returns before the app starts exiting.
    await app.evaluate(({ app: electronApp }) => {
      setImmediate(() => {
        electronApp.quit();
      });
    });
  }
  expect(await exited).toEqual([0, null]);
}

export async function killApp({ app }: Pick<LaunchedApp, 'app'>): Promise<void> {
  const exited = once(app.process(), 'exit');
  app.process().kill('SIGKILL');
  await exited;
}
