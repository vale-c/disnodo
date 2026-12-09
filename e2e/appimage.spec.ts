import { once } from 'node:events';
import {
  copyFileSync,
  existsSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  statSync,
} from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { isolatedBus } from './keyring';
import { launchApp, type LaunchedApp } from './launch';
import { answerConfirmations } from './quit-helpers';
import { isProcessAlive, testShellEnv, typeInTerminal, waitForTerminal } from './terminal-helpers';
import { addProject, createRepo, createWorkspace, openTerminal } from './workspace';

// The packaged AppImage with sessions that keep running: a crash of the app, an AppImage replaced
// while sessions run (renamed over while the app runs, overwritten in place while it is down),
// reconnection to the same shells by another build, several busy sessions at once, a terminal
// query answered while detached, the runtime's own systemd scope, and what the runtime costs.
// Run with two AppImages of different commits:
//   DISNODO_TEST_APPIMAGE=A.AppImage DISNODO_TEST_APPIMAGE_NEXT=B.AppImage \
//     pnpm playwright test e2e/appimage.spec.ts
// Each copy lives beside A, never in /tmp. The keyring is a GNOME Keyring of the test's own.

const first = process.env['DISNODO_TEST_APPIMAGE'];
const next = process.env['DISNODO_TEST_APPIMAGE_NEXT'];
test.skip(!first || !next, 'Set DISNODO_TEST_APPIMAGE and DISNODO_TEST_APPIMAGE_NEXT.');

const busy = 4;

interface Proc {
  readonly pid: number;
  readonly exe: string;
  readonly cmdline: string[];
}

function processes(): Proc[] {
  return readdirSync('/proc').flatMap((entry) => {
    if (!/^\d+$/.test(entry)) return [];
    try {
      return [
        {
          pid: Number(entry),
          exe: readlinkSync(`/proc/${entry}/exe`),
          cmdline: readFileSync(`/proc/${entry}/cmdline`, 'utf8').split('\0'),
        },
      ];
    } catch {
      return [];
    }
  });
}

/** The app's main process: the packaged executable, not a Chromium helper, under `root`. */
function appMainPid(root: number): number {
  const parent = (pid: number) =>
    Number(readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1]!.split(' ')[1]);
  const under = (pid: number): boolean => {
    for (let at = pid; at > 1; at = parent(at)) if (at === root) return true;
    return false;
  };
  const main = processes().filter(
    ({ pid, exe, cmdline }) =>
      exe.endsWith('/disnodo') && !cmdline.some((arg) => arg.startsWith('--type=')) && under(pid),
  );
  expect(main).toHaveLength(1);
  return main[0]!.pid;
}

/** Runtimes of this user data folder, by the environment each started with. */
function runtimesFor(userDataDir: string): number[] {
  const marker = `DISNODO_RUNTIME_DIR=${join(userDataDir, 'runtime')}\0`;
  return processes().flatMap(({ pid }) => {
    try {
      return readFileSync(`/proc/${pid}/environ`, 'latin1').includes(marker) ? [pid] : [];
    } catch {
      return [];
    }
  });
}

/** What the runtime costs, from the kernel's own accounting. */
function cost(pid: number) {
  const rollup = readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8');
  const kb = (field: string) => Number(new RegExp(`^${field}:\\s+(\\d+)`, 'm').exec(rollup)?.[1]);
  const stat = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1]!.split(' ');
  return {
    rssKb: kb('Rss'),
    pssKb: kb('Pss'),
    cpuTicks: Number(stat[11]) + Number(stat[12]),
    threads: Number(stat[17]),
  };
}

const sessions = (page: Page) =>
  page.evaluate(async () =>
    (await window.disnodo.terminal.list()).flatMap((session) =>
      session.status.kind === 'running' && session.persistent
        ? [{ id: session.id, pid: session.status.pid }]
        : [],
    ),
  );

const count = (file: string) => {
  try {
    return Number(readFileSync(file, 'utf8').trim());
  } catch {
    return 0;
  }
};

test('the AppImage keeps sessions through a crash and a replaced AppImage', async () => {
  test.setTimeout(300_000);
  const work = await mkdtemp(join(dirname(first!), 'validate-'));
  const installed = join(work, 'Disnodo.AppImage');
  copyFileSync(first!, installed);
  const userDataDir = join(work, 'state');
  const bus = await isolatedBus();
  await bus.startKeyring();
  const env = { ...testShellEnv, DBUS_SESSION_BUS_ADDRESS: bus.address };
  const repo = await createRepo();
  const runs: LaunchedApp[] = [];
  const launch = async () => {
    const run = await launchApp(env, { executable: installed, keepUserData: true, userDataDir });
    runs.push(run);
    return run;
  };
  const crash = async (run: LaunchedApp) => {
    const exited = once(run.app.process(), 'exit');
    process.kill(appMainPid(run.app.process().pid!), 'SIGKILL');
    await exited;
  };
  const evidence: Record<string, unknown> = {};
  try {
    const a = await launch();
    expect(await a.app.evaluate(({ app }) => app.isPackaged)).toBe(true);
    expect(
      await a.window.evaluate(() => window.disnodo.settings.set({ persistentSessions: true })),
    ).toMatchObject({ ok: true });
    const project = await addProject(a, repo.root);
    const workspace = await createWorkspace(a.window, project, 'Kept work');
    await a.window.getByRole('navigation').getByText('Kept work', { exact: true }).click();
    await openTerminal(a.window);
    for (let n = 1; n < busy; n++) {
      const created = await a.window.evaluate(
        (id) => window.disnodo.terminal.create({ workspaceId: id, size: { cols: 100, rows: 30 } }),
        workspace.id,
      );
      expect(created.ok).toBe(true);
    }
    await expect.poll(async () => (await sessions(a.window)).length).toBe(busy);
    const shells = await sessions(a.window);
    // Every session but the shown one counts, to its own file, all the time.
    const counters = shells.slice(1).map(({ id }, n) => ({ id, file: join(work, `count-${n}`) }));
    for (const { id, file } of counters) {
      await a.window.evaluate(
        ([session, path]) => {
          window.disnodo.terminal.input(
            session,
            `n=0; while :; do n=$((n+1)); echo $n > '${path}'; echo "tick $n"; sleep 0.1; done\r`,
          );
        },
        [id, file] as const,
      );
    }
    await expect.poll(() => counters.every(({ file }) => count(file) > 5)).toBe(true);

    const [runtime, ...others] = runtimesFor(userDataDir);
    expect(others).toEqual([]);
    expect(runtime).toBeDefined();
    const exe = readlinkSync(`/proc/${runtime}/exe`);
    const appMain = appMainPid(a.app.process().pid!);
    evidence['runtimeExe'] = exe;
    evidence['appExe'] = readlinkSync(`/proc/${appMain}/exe`);
    // The runtime runs from its own mount of its own copy, not the app's.
    expect(exe).not.toBe(evidence['appExe']);
    expect(exe.startsWith(dirname(evidence['appExe'] as string))).toBe(false);
    const cgroup = (pid: number) => readFileSync(`/proc/${pid}/cgroup`, 'utf8').trim();
    evidence['runtimeCgroup'] = cgroup(runtime!);
    evidence['appCgroup'] = cgroup(appMain);
    expect(cgroup(runtime!)).toMatch(/\/disnodo-runtime-[0-9a-f]+\.scope$/);
    expect(cgroup(runtime!)).not.toBe(cgroup(appMain));
    for (const { pid } of shells) expect(cgroup(pid)).toBe(cgroup(runtime!));

    // What the runtime costs with the sessions busy, over ten seconds.
    const before = cost(runtime!);
    await new Promise((resolve) => setTimeout(resolve, 10_000));
    const after = cost(runtime!);
    evidence['runtimeCost'] = {
      ...after,
      cpuPercent: ((after.cpuTicks - before.cpuTicks) / 100 / 10) * 100,
      busySessions: counters.length,
      copyBytes: statSync(exe.replace(/\/tmp\/.mount_[^/]+.*/, '') === exe ? exe : exe).size,
    };
    evidence['appMainRssKb'] = cost(appMain).rssKb;

    // A terminal query asked while no window is attached is answered by the runtime.
    await typeInTerminal(
      a.window,
      `sleep 3; printf '\\033[c'; IFS= read -rs -t 5 -d c r && echo "DA-answered" || echo "DA-missing"`,
    );
    // An update renames a new AppImage over the old one while the app runs.
    copyFileSync(next!, `${installed}.new`);
    renameSync(`${installed}.new`, installed);
    await crash(a);
    for (const { pid } of shells) expect(isProcessAlive(pid)).toBe(true);
    const detached = counters.map(({ file }) => count(file));
    await new Promise((resolve) => setTimeout(resolve, 5_000));
    counters.forEach(({ file }, n) => {
      expect(count(file)).toBeGreaterThan(detached[n]! + 20);
    });

    // The next build reconnects to the same shells, still counting, and types into them.
    const b = await launch();
    await expect.poll(() => sessions(b.window)).toEqual(shells);
    expect(runtimesFor(userDataDir)).toEqual([runtime]);
    await b.window.getByRole('navigation').getByText('Kept work', { exact: true }).click();
    await waitForTerminal(b.window, /DA-answered/);
    await typeInTerminal(b.window, 'echo "again-$$"');
    await waitForTerminal(b.window, new RegExp(`again-${shells[0]!.pid}`));
    // A new session goes to the same runtime: one runtime, whichever build asks.
    const more = await b.window.evaluate(
      (id) => window.disnodo.terminal.create({ workspaceId: id, size: { cols: 100, rows: 30 } }),
      workspace.id,
    );
    expect(more.ok).toBe(true);
    await expect.poll(async () => (await sessions(b.window)).length).toBe(busy + 1);
    expect(runtimesFor(userDataDir)).toEqual([runtime]);

    // Overwritten in place while the app is down: the runtime's own copy is untouched.
    await crash(b);
    copyFileSync(first!, installed);
    const c = await launch();
    await expect.poll(async () => (await sessions(c.window)).length).toBe(busy + 1);
    expect(runtimesFor(userDataDir)).toEqual([runtime]);
    counters.forEach(({ file }) => {
      expect(count(file)).toBeGreaterThan(50);
    });

    // Stop all: no shell, no runtime and no mount of it is left.
    await answerConfirmations(c.app, 0);
    const stopped = once(c.app.process(), 'exit');
    await c.window.evaluate(() => window.disnodo.quitAndStopAll());
    await stopped;
    for (const { pid } of shells) await expect.poll(() => isProcessAlive(pid)).toBe(false);
    await expect.poll(() => runtimesFor(userDataDir)).toEqual([]);
    await expect
      .poll(() =>
        readFileSync('/proc/self/mountinfo', 'utf8').includes(exe.split('/').slice(0, 3).join('/')),
      )
      .toBe(false);
    test.info().annotations.push({ type: 'evidence', description: JSON.stringify(evidence) });
    console.log(`evidence ${JSON.stringify(evidence)}`);
  } finally {
    for (const run of runs) await run.close().catch(() => undefined);
    for (const pid of runtimesFor(userDataDir)) process.kill(pid, 'SIGKILL');
    await bus.close();
    await repo.remove();
    if (existsSync(work)) await rm(work, { recursive: true, force: true });
  }
});
