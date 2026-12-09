import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import {
  copyFileSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  statSync,
} from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { isolatedBus } from './keyring';
import { launchApp, type LaunchedApp } from './launch';
import { answerConfirmations } from './quit-helpers';
import { killRuntimes, runtimesFor, signal } from './runtime-helpers';
import { isProcessAlive, testShellEnv, typeInTerminal, waitForTerminal } from './terminal-helpers';
import { addProject, createRepo, createWorkspace, openTerminal } from './workspace';

// The packaged AppImage with sessions that keep running: a crash of the app, an AppImage replaced
// while sessions run (renamed over while the app runs, overwritten in place while it is down),
// reconnection to the same shells by another build, several busy sessions at once, a terminal
// query answered while detached, the runtime's own systemd scope, nothing of the app's mount held
// by the runtime or the process serving its copy's mount, and what the runtime costs. Run with two AppImages of different commits:
//   DISNODO_TEST_APPIMAGE=A.AppImage DISNODO_TEST_APPIMAGE_NEXT=B.AppImage \
//     pnpm playwright test e2e/appimage.spec.ts
// B must open A's state, so build it from A's commit or a later one; an empty commit on top will
// do. Copies live beside A, never in /tmp. The keyring is a GNOME Keyring of the test's own.

const first = process.env['DISNODO_TEST_APPIMAGE'];
const next = process.env['DISNODO_TEST_APPIMAGE_NEXT'];
test.skip(!first || !next, 'Set DISNODO_TEST_APPIMAGE and DISNODO_TEST_APPIMAGE_NEXT.');

/** Sessions open at once, all but one printing all the time. */
const busy = 4;

const parentOf = (pid: number) =>
  Number(readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1]!.split(' ')[1]);

/** The app's main process under `root`: the packaged executable, not a Chromium helper. */
function appMainPid(root: number): number {
  const under = (pid: number): boolean => {
    for (let at = pid; at > 1; at = parentOf(at)) if (at === root) return true;
    return false;
  };
  const main = readdirSync('/proc').flatMap((entry) => {
    if (!/^\d+$/.test(entry)) return [];
    try {
      const exe = readlinkSync(`/proc/${entry}/exe`);
      // A Chromium helper rewrites its command line into one string.
      const args = readFileSync(`/proc/${entry}/cmdline`, 'utf8');
      const pid = Number(entry);
      return exe.endsWith('/disnodo') &&
        !args.includes('--type=') &&
        !args.includes('runtime.js') &&
        under(pid)
        ? [pid]
        : [];
    } catch {
      return [];
    }
  });
  expect(main).toHaveLength(1);
  return main[0]!;
}

/** The runtime, by the identity file it writes. */
const runtimeOf = (userDataDir: string) =>
  (
    JSON.parse(readFileSync(join(userDataDir, 'runtime', 'runtime-v1.json'), 'utf8')) as {
      pid: number;
    }
  ).pid;

/** Every file a process holds or maps on an AppImage mount. */
function onMounts(pid: number): string[] {
  const fds = readdirSync(`/proc/${pid}/fd`).map((fd) => {
    try {
      return readlinkSync(`/proc/${pid}/fd/${fd}`);
    } catch {
      return '';
    }
  });
  const maps = readFileSync(`/proc/${pid}/maps`, 'utf8')
    .split('\n')
    .map((line) => line.split(/\s+/)[5] ?? '');
  // The AppImage runtime mounts under TMPDIR, as tmpdir() reads it.
  return [...fds, ...maps].filter((path) => path.startsWith(join(tmpdir(), '.mount_')));
}

const mounted = (dir: string) =>
  readFileSync('/proc/self/mountinfo', 'utf8')
    .split('\n')
    // The kernel escapes spaces and other separators in mount points as octal.
    .some(
      (line) =>
        line
          .split(' ')[4]
          ?.replace(/\\([0-7]{3})/g, (_, octal: string) =>
            String.fromCharCode(parseInt(octal, 8)),
          ) === dir,
    );

/** The processes that run `file`. */
const running = (file: string) =>
  readdirSync('/proc').filter((entry) => {
    try {
      return /^\d+$/.test(entry) && readlinkSync(`/proc/${entry}/exe`) === file;
    } catch {
      return false;
    }
  });

/** What a process costs, from the kernel's own accounting. */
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
  // Two builds, or nothing here checks a reconnection across builds.
  expect(spawnSync('cmp', ['-s', first!, next!]).status).toBe(1);
  const work = await mkdtemp(join(dirname(first!), 'validate-'));
  const installed = join(work, 'Disnodo.AppImage');
  copyFileSync(first!, installed);
  const userDataDir = join(work, 'state');
  const bus = await isolatedBus();
  const env = { ...testShellEnv, DBUS_SESSION_BUS_ADDRESS: bus.address };
  const repo = await createRepo();
  const runs: LaunchedApp[] = [];
  const launch = async () => {
    const run = await launchApp(env, { executable: installed, keepUserData: true, userDataDir });
    runs.push(run);
    return run;
  };
  /** A SIGKILL of the app's main process: its AppImage then exits and its mount goes. */
  const crash = async (run: LaunchedApp) => {
    const appMain = appMainPid(run.app.process().pid!);
    const mount = dirname(readlinkSync(`/proc/${appMain}/exe`));
    const exited = once(run.app.process(), 'exit');
    process.kill(appMain, 'SIGKILL');
    await exited;
    await expect.poll(() => mounted(mount)).toBe(false);
    // The process that served the mount may still run the file for a moment after unmounting it.
    await expect.poll(() => running(installed)).toEqual([]);
  };
  const evidence: Record<string, unknown> = {};
  try {
    await bus.startKeyring();
    const a = await launch();
    expect(await a.app.evaluate(({ app }) => app.isPackaged)).toBe(true);
    const set = await a.window.evaluate(() =>
      window.disnodo.settings.set({ persistentSessions: true }),
    );
    expect(set).toMatchObject({ ok: true });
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

    // The runtime runs from its own copy's mount, in a scope of its own, holding nothing of the
    // app's mount: neither it nor the process that serves its copy's mount.
    const runtime = runtimeOf(userDataDir);
    // An AppImage's own process becomes the program, keeping its pid; another serves its mount.
    const servers = runtimesFor(userDataDir).filter((pid) => pid !== runtime);
    expect(servers).toHaveLength(1);
    const server = servers[0]!;
    expect(readlinkSync(`/proc/${server}/exe`)).toMatch(/\/runtime\/app\/disnodo-.*\.AppImage$/);
    const exe = readlinkSync(`/proc/${runtime}/exe`);
    const appMain = appMainPid(a.app.process().pid!);
    const appMount = dirname(readlinkSync(`/proc/${appMain}/exe`));
    const ownMount = dirname(exe);
    expect(ownMount).not.toBe(appMount);
    for (const pid of [runtime, server]) {
      expect(onMounts(pid).filter((path) => !path.startsWith(ownMount))).toEqual([]);
    }
    const cgroup = (pid: number) => readFileSync(`/proc/${pid}/cgroup`, 'utf8').trim();
    evidence['runtimeCgroup'] = cgroup(runtime);
    evidence['appCgroup'] = cgroup(appMain);
    expect(cgroup(runtime)).toMatch(/\/disnodo-runtime-[0-9a-f]+\.scope$/);
    expect(cgroup(server)).toBe(cgroup(runtime));
    expect(cgroup(runtime)).not.toBe(cgroup(appMain));
    for (const { pid } of shells) expect(cgroup(pid)).toBe(cgroup(runtime));

    // What the runtime costs with the sessions busy, over ten seconds.
    const before = cost(runtime);
    await new Promise((resolve) => setTimeout(resolve, 10_000));
    const after = cost(runtime);
    const copies = join(userDataDir, 'runtime', 'app');
    evidence['runtime'] = {
      ...after,
      cpuPercent: (after.cpuTicks - before.cpuTicks) / 10,
      busySessions: counters.length,
    };
    evidence['mountServer'] = cost(server);
    evidence['app'] = cost(appMain);
    evidence['copyBytes'] = readdirSync(copies).map((name) => statSync(join(copies, name)).size);

    // A terminal query asked while no window is attached is answered by the runtime.
    await typeInTerminal(
      a.window,
      `sleep 3; printf '\\033[c'; IFS= read -rs -t 5 -d c r && echo "DA-""answered" || echo "DA-missing"`,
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
    expect(runtimeOf(userDataDir)).toBe(runtime);
    expect(runtimesFor(userDataDir).sort()).toEqual([runtime, server].sort());

    // Overwritten in place while the app is down: the runtime's own copy is untouched.
    await crash(b);
    copyFileSync(first!, installed);
    const c = await launch();
    await expect.poll(async () => (await sessions(c.window)).length).toBe(busy + 1);
    expect(runtimesFor(userDataDir).sort()).toEqual([runtime, server].sort());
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
    await expect.poll(() => mounted(ownMount)).toBe(false);
    console.log(`evidence ${JSON.stringify(evidence)}`);
  } finally {
    try {
      console.log(readFileSync(join(userDataDir, 'runtime', 'runtime.log'), 'utf8'));
    } catch {
      // No runtime started.
    }
    for (const run of runs) await run.close().catch(() => undefined);
    // Asked first, so the copy's mount is undone by its own process rather than left stale.
    for (const pid of runtimesFor(userDataDir)) signal(pid, 'SIGTERM');
    const deadline = Date.now() + 5_000;
    while (runtimesFor(userDataDir).length > 0 && Date.now() < deadline)
      await new Promise((resolve) => setTimeout(resolve, 100));
    killRuntimes(userDataDir);
    await bus.close();
    await repo.remove();
    await rm(work, { recursive: true, force: true });
  }
});
