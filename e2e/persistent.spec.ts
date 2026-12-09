import { once } from 'node:events';
import { readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { launchApp, type LaunchedApp } from './launch';
import { answerConfirmations, quitApp } from './quit-helpers';
import { runtimesFor } from './runtime-helpers';
import {
  isProcessAlive,
  terminalText,
  testShellEnv,
  typeInTerminal,
  waitForTerminal,
} from './terminal-helpers';
import { processesMentioning } from './preview-helpers';
import {
  addProject,
  approveRecipe,
  createRepo,
  createWorkspace,
  nodeCommand,
  openTerminal,
} from './workspace';

// Sessions kept by the persistent runtime outlive the app: a SIGKILL of the app, a quit, and a
// relaunch find the same shells, with their screens, still taking input. Stopping everything
// leaves no shell and no runtime behind.

test.skip(process.platform === 'win32', 'The session runtime is not available on Windows.');

// No keyring runs where the end-to-end suite does; the key is then kept unencrypted, which the
// app allows only with the isolated user data folder the harness sets.
const env = { ...testShellEnv, DISNODO_TEST_INSECURE_RUNTIME_KEY: '1' };

interface Shell {
  readonly id: string;
  readonly pid: number;
}

const running = (page: Page) =>
  page.evaluate(async () =>
    (await window.disnodo.terminal.list()).flatMap((session) =>
      session.status.kind === 'running' && session.persistent
        ? [{ id: session.id, pid: session.status.pid }]
        : [],
    ),
  );

/** The runtime this user data folder's app started, by the identity file it writes. */
function runtimePid(userDataDir: string): number | undefined {
  try {
    const identity = JSON.parse(
      readFileSync(join(userDataDir, 'runtime', 'runtime-v1.json'), 'utf8'),
    ) as { pid: number };
    return isProcessAlive(identity.pid) ? identity.pid : undefined;
  } catch {
    return undefined;
  }
}

function openTargets(pid: number): string[] {
  return readdirSync(`/proc/${pid}/fd`).map((fd) => {
    try {
      return readlinkSync(`/proc/${pid}/fd/${fd}`);
    } catch {
      return '';
    }
  });
}

async function killApp(run: LaunchedApp): Promise<void> {
  const child = run.app.process();
  const exited = once(child, 'exit');
  child.kill('SIGKILL');
  await exited;
}

async function showWorkspace(page: Page, name: string): Promise<void> {
  await page.getByRole('navigation').getByText(name, { exact: true }).first().click();
}

test.describe('sessions that keep running', () => {
  test.skip(process.platform !== 'linux', '/proc is read to check processes.');

  test('survive a crash and a quit, answer terminal queries meanwhile, and stop all at once', async () => {
    test.setTimeout(120_000);
    const repo = await createRepo();
    let userDataDir: string | undefined;
    const runs: LaunchedApp[] = [];
    const launch = async () => {
      const run = await launchApp(env, {
        keepUserData: true,
        ...(userDataDir !== undefined && { userDataDir }),
      });
      userDataDir = run.userDataDir;
      runs.push(run);
      return run;
    };
    try {
      const first = await launch();
      const page = first.window;
      const set = await page.evaluate(() =>
        window.disnodo.settings.set({ persistentSessions: true }),
      );
      expect(set.ok).toBe(true);
      const project = await addProject(first, repo.root);
      await createWorkspace(page, project, 'Kept work');
      await showWorkspace(page, 'Kept work');

      // Two shells, so reconnecting brings back each of several at once.
      await openTerminal(page);
      await typeInTerminal(page, 'echo "first-$$"');
      await waitForTerminal(page, /first-\d+/);
      await page.keyboard.press('Control+Shift+T');
      await expect.poll(async () => (await running(page)).length).toBe(2);
      await expect.poll(() => terminalText(page)).toMatch(/^bash-[\d.]+\$\s*$/);
      await typeInTerminal(page, 'echo "second-$$"');
      await waitForTerminal(page, /second-\d+/);
      const shells: Shell[] = await running(page);

      const runtime = runtimePid(first.userDataDir);
      expect(runtime).toBeDefined();
      // The runtime holds nothing of the app's: no cache, lock or socket in its folder but its own.
      const held = openTargets(runtime!).filter(
        (target) => target.startsWith(first.userDataDir) && !target.includes('/runtime/'),
      );
      expect(held).toEqual([]);
      // Nothing of the runtime reaches the shells: not its key, nor its socket.
      for (const { pid } of shells) {
        const environ = readFileSync(`/proc/${pid}/environ`, 'latin1');
        expect(environ).not.toContain('DISNODO_RUNTIME');
        expect(environ).not.toContain('ELECTRON_RUN_AS_NODE');
        expect(openTargets(pid).filter((target) => target.startsWith('socket:'))).toEqual([]);
      }

      // A terminal query asked while no window is attached is answered by the runtime.
      await typeInTerminal(
        page,
        `sleep 3; printf '\\033[c'; IFS= read -rs -t 5 -d c r && echo "DA-""answered" || echo "DA-missing"`,
      );
      await killApp(first);
      for (const { pid } of shells) expect(isProcessAlive(pid)).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 5_000));

      // The next run finds the same shells, with what they printed, and types into them.
      const second = await launch();
      await expect.poll(() => running(second.window)).toEqual(shells);
      await showWorkspace(second.window, 'Kept work');
      // A SIGKILL can lose which terminal was shown last; each comes back with its screen.
      await waitForTerminal(second.window, new RegExp(`first-${shells[0]!.pid}`));
      await second.window.keyboard.press('Control+Tab');
      await waitForTerminal(second.window, new RegExp(`second-${shells[1]!.pid}`));
      await waitForTerminal(second.window, /DA-answered/);
      await typeInTerminal(second.window, 'echo "again-$$"');
      await waitForTerminal(second.window, new RegExp(`again-${shells[1]!.pid}`));
      // The shell's delegation token outlived the crash with it, so `disnodo` still answers it.
      await typeInTerminal(second.window, 'disnodo list');
      await waitForTerminal(second.window, /delegated nothing yet/);
      expect(runtimePid(second.userDataDir)).toBe(runtime);

      // A quit leaves them running too, without asking.
      await answerConfirmations(second.app, 1);
      const quit = once(second.app.process(), 'exit');
      await second.app.evaluate(({ app }) => {
        setImmediate(() => {
          app.quit();
        });
      });
      expect(await quit).toEqual([0, null]);
      for (const { pid } of shells) expect(isProcessAlive(pid)).toBe(true);

      const third = await launch();
      await expect.poll(() => running(third.window)).toEqual(shells);
      expect(runtimesFor(third.userDataDir)).toEqual([runtime]);

      // Quit and stop all sessions: every shell ends, and the runtime with them.
      await answerConfirmations(third.app, 0);
      const stopped = once(third.app.process(), 'exit');
      await third.window.evaluate(() => window.disnodo.quitAndStopAll());
      expect(await stopped).toEqual([0, null]);
      for (const { pid } of shells) {
        await expect.poll(() => isProcessAlive(pid)).toBe(false);
      }
      await expect.poll(() => runtimesFor(third.userDataDir)).toEqual([]);
    } finally {
      for (const run of runs) await run.close().catch(() => undefined);
      if (userDataDir) {
        for (const pid of runtimesFor(userDataDir)) process.kill(pid, 'SIGKILL');
        await rm(userDataDir, { recursive: true, force: true });
      }
      await repo.remove();
    }
  });

  test('a recipe service keeps running through a crash and a quit, and dies with its runtime', async () => {
    test.setTimeout(150_000);
    const marker = `kept-service-${process.pid}-${Date.now()}`;
    const server = `/*${marker}*/ require('http').createServer((q, s) => s.end('kept')).listen(process.env.PORT, '127.0.0.1', () => console.log('serving ' + process.pid))`;
    const repo = await createRepo({ recipe: { run: nodeCommand(server) } });
    let userDataDir: string | undefined;
    const runs: LaunchedApp[] = [];
    const launch = async () => {
      const run = await launchApp(env, {
        keepUserData: true,
        ...(userDataDir !== undefined && { userDataDir }),
      });
      userDataDir = run.userDataDir;
      runs.push(run);
      return run;
    };
    const environment = async (page: Page) => {
      const [workspace] = await page.evaluate(() => window.disnodo.workspaces.list());
      return workspace?.environment;
    };
    const page = async (run: LaunchedApp) => {
      await expect
        .poll(
          async () => {
            const state = await environment(run.window);
            return state?.phase === 'running' ? state.page?.port : undefined;
          },
          { timeout: 30_000 },
        )
        .toBeDefined();
      const state = await environment(run.window);
      return (state as { page: { port: number } }).page.port;
    };
    // The server itself, not the shells that started it.
    const serverPids = () =>
      processesMentioning(marker).filter((found) => {
        try {
          return readlinkSync(`/proc/${found}/exe`).includes('electron');
        } catch {
          return false;
        }
      });
    const answers = (port: number) =>
      fetch(`http://127.0.0.1:${port}/`).then(
        (response) => response.text(),
        () => 'nothing',
      );
    try {
      const first = await launch();
      expect(
        (
          await first.window.evaluate(() =>
            window.disnodo.settings.set({ persistentSessions: true }),
          )
        ).ok,
      ).toBe(true);
      const project = await addProject(first, repo.root);
      await approveRecipe(first.window, project);
      const workspace = await createWorkspace(first.window, project, 'Kept server');
      await first.window.evaluate((id) => window.disnodo.workspaces.start(id), workspace.id);
      const port = await page(first);
      expect(port).toBe(workspace.ports[0]);
      expect(await answers(port)).toBe('kept');
      const [pid] = serverPids();
      expect(pid).toBeDefined();
      // The runtime runs it.
      const runtime = runtimePid(first.userDataDir)!;
      expect(runtime).toBeDefined();
      const ancestors = (from: number) => {
        const found: number[] = [];
        for (let at = from; at > 1;) {
          at = Number(readFileSync(`/proc/${at}/stat`, 'utf8').split(') ')[1]!.split(' ')[1]);
          found.push(at);
        }
        return found;
      };
      expect(ancestors(pid!)).toContain(runtime);

      // A crash of the app leaves it serving; the next run shows it as running, with its log.
      await killApp(first);
      expect(await answers(port)).toBe('kept');
      const second = await launch();
      expect(await page(second)).toBe(port);
      const log = await second.window.evaluate(
        (id) => window.disnodo.workspaces.output(id, 0),
        workspace.id,
      );
      expect(log.text).toContain(`serving ${pid}`);

      // A quit leaves it serving too, and the next run can stop and start it.
      await answerConfirmations(second.app, 1);
      const quit = once(second.app.process(), 'exit');
      await second.app.evaluate(({ app }) => {
        setImmediate(() => {
          app.quit();
        });
      });
      expect(await quit).toEqual([0, null]);
      expect(isProcessAlive(pid!)).toBe(true);
      const third = await launch();
      expect(await page(third)).toBe(port);
      expect(runtimesFor(third.userDataDir)).toEqual([runtime]);
      expect(
        await third.window.evaluate((id) => window.disnodo.workspaces.stop(id), workspace.id),
      ).toMatchObject({ ok: true });
      await expect.poll(() => isProcessAlive(pid!)).toBe(false);
      await third.window.evaluate((id) => window.disnodo.workspaces.start(id), workspace.id);
      expect(await page(third)).toBe(port);
      const [restarted] = serverPids();
      expect(restarted).toBeDefined();

      // Nothing the runtime ran outlives it, even when it is killed outright.
      await answerConfirmations(third.app, 0);
      process.kill(runtime, 'SIGKILL');
      await expect.poll(() => isProcessAlive(restarted!), { timeout: 15_000 }).toBe(false);
      await expect.poll(async () => (await environment(third.window))?.phase).toBe('exited');
      expect(await answers(port)).toBe('nothing');

      // Started again, in a new runtime; quit and stop all ends it and the runtime.
      await third.window.evaluate((id) => window.disnodo.workspaces.start(id), workspace.id);
      expect(await page(third)).toBe(port);
      const [last] = serverPids();
      expect(last).toBeDefined();
      expect(ancestors(last!)).toContain(runtimePid(third.userDataDir));
      await answerConfirmations(third.app, 0);
      const stopped = once(third.app.process(), 'exit');
      await third.window.evaluate(() => window.disnodo.quitAndStopAll());
      expect(await stopped).toEqual([0, null]);
      await expect.poll(() => isProcessAlive(last!)).toBe(false);
      await expect.poll(() => runtimesFor(third.userDataDir)).toEqual([]);
      expect(await answers(port)).toBe('nothing');
    } finally {
      for (const run of runs) await run.close().catch(() => undefined);
      if (userDataDir) {
        for (const pid of runtimesFor(userDataDir)) process.kill(pid, 'SIGKILL');
        await rm(userDataDir, { recursive: true, force: true });
      }
      for (const pid of processesMentioning(marker)) process.kill(pid, 'SIGKILL');
      await repo.remove();
    }
  });

  test('a quit with the setting turned off stops the sessions an earlier run kept', async () => {
    test.setTimeout(90_000);
    const repo = await createRepo();
    let userDataDir: string | undefined;
    const runs: LaunchedApp[] = [];
    try {
      const first = await launchApp(env, { keepUserData: true });
      runs.push(first);
      userDataDir = first.userDataDir;
      await first.window.evaluate(() => window.disnodo.settings.set({ persistentSessions: true }));
      const project = await addProject(first, repo.root);
      await createWorkspace(first.window, project, 'Kept work');
      await showWorkspace(first.window, 'Kept work');
      await openTerminal(first.window);
      await expect.poll(async () => (await running(first.window)).length).toBe(1);
      const [shell] = await running(first.window);
      await killApp(first);

      const second = await launchApp(env, { keepUserData: true, userDataDir });
      runs.push(second);
      await expect.poll(() => running(second.window)).toEqual([shell]);
      await second.window.evaluate(() =>
        window.disnodo.settings.set({ persistentSessions: false }),
      );
      await quitApp(second);
      await expect.poll(() => isProcessAlive(shell!.pid)).toBe(false);
      await expect.poll(() => runtimesFor(userDataDir!)).toEqual([]);
    } finally {
      for (const run of runs) await run.close().catch(() => undefined);
      if (userDataDir) {
        for (const pid of runtimesFor(userDataDir)) process.kill(pid, 'SIGKILL');
        await rm(userDataDir, { recursive: true, force: true });
      }
      await repo.remove();
    }
  });

  test('quit and stop all ends a runtime that no longer answers, and everything it ran', async () => {
    test.setTimeout(90_000);
    const repo = await createRepo();
    let userDataDir: string | undefined;
    let run: LaunchedApp | undefined;
    try {
      run = await launchApp(env, { keepUserData: true });
      userDataDir = run.userDataDir;
      await run.window.evaluate(() => window.disnodo.settings.set({ persistentSessions: true }));
      const project = await addProject(run, repo.root);
      await createWorkspace(run.window, project, 'Kept work');
      await showWorkspace(run.window, 'Kept work');
      await openTerminal(run.window);
      await expect.poll(async () => (await running(run!.window)).length).toBe(1);
      const [shell] = await running(run.window);
      const runtime = runtimePid(userDataDir)!;
      // Stuck: it holds its socket and its sessions, and answers nothing, not even SIGTERM.
      process.kill(runtime, 'SIGSTOP');
      await answerConfirmations(run.app, 0);
      const stopped = once(run.app.process(), 'exit');
      await run.window.evaluate(() => window.disnodo.quitAndStopAll());
      expect(await stopped).toEqual([0, null]);
      await expect.poll(() => isProcessAlive(runtime)).toBe(false);
      await expect.poll(() => isProcessAlive(shell!.pid)).toBe(false);
    } finally {
      await run?.close().catch(() => undefined);
      if (userDataDir) {
        for (const pid of runtimesFor(userDataDir)) process.kill(pid, 'SIGKILL');
        await rm(userDataDir, { recursive: true, force: true });
      }
      await repo.remove();
    }
  });
});
