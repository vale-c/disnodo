import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, readdirSync, readFileSync, readlinkSync, renameSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, test } from '@playwright/test';
import { isolatedBus } from './keyring';
import { quitApp, sameState, type LaunchedApp } from './launch';
import {
  isProcessAlive,
  keptShells,
  openFiles,
  parentOf,
  runtimePid,
  runtimesFor,
} from './processes';
import { openTerminal, typeInTerminal, waitForTerminal } from './ui';
import { addProject, createRepo, createWorkspace } from './workspace';

// The packaged AppImage with kept sessions, across a crash and a replaced AppImage. Run with two
// AppImages, the second built from the first's commit or a later one (an empty commit will do):
//   DISNODO_TEST_APPIMAGE=A.AppImage DISNODO_TEST_APPIMAGE_NEXT=B.AppImage \
//     pnpm playwright test e2e/appimage.spec.ts
// Copies live beside A, never in /tmp.

const first = process.env['DISNODO_TEST_APPIMAGE'];
const next = process.env['DISNODO_TEST_APPIMAGE_NEXT'];
test.skip(!first || !next, 'Set DISNODO_TEST_APPIMAGE and DISNODO_TEST_APPIMAGE_NEXT.');

/** Sessions open at once, all but one printing all the time. */
const busy = 4;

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

/** Every file a process holds or maps on an AppImage mount. */
function onMounts(pid: number): string[] {
  const maps = readFileSync(`/proc/${pid}/maps`, 'utf8')
    .split('\n')
    .map((line) => line.split(/\s+/)[5] ?? '');
  // The AppImage runtime mounts under TMPDIR, as tmpdir() reads it.
  return [...openFiles(pid), ...maps].filter((path) => path.startsWith(join(tmpdir(), '.mount_')));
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
  const repo = await createRepo();
  const runs = sameState(
    { DBUS_SESSION_BUS_ADDRESS: bus.address },
    { executable: installed, userDataDir },
  );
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
  try {
    await bus.startKeyring();
    const a = await runs.launch();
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
    await expect.poll(async () => (await keptShells(a.window)).length).toBe(busy);
    const shells = await keptShells(a.window);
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
    const runtime = runtimePid(userDataDir);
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
    expect(cgroup(runtime)).toMatch(/\/disnodo-runtime-[0-9a-f]+\.scope$/);
    expect(cgroup(server)).toBe(cgroup(runtime));
    expect(cgroup(runtime)).not.toBe(cgroup(appMain));
    for (const { pid } of shells) expect(cgroup(pid)).toBe(cgroup(runtime));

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
    const b = await runs.launch();
    await expect.poll(() => keptShells(b.window)).toEqual(shells);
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
    await expect.poll(async () => (await keptShells(b.window)).length).toBe(busy + 1);
    expect(runtimePid(userDataDir)).toBe(runtime);
    expect(runtimesFor(userDataDir).sort()).toEqual([runtime, server].sort());

    // Overwritten in place while the app is down: the runtime's own copy is untouched.
    await crash(b);
    copyFileSync(first!, installed);
    const c = await runs.launch();
    await expect.poll(async () => (await keptShells(c.window)).length).toBe(busy + 1);
    expect(runtimesFor(userDataDir).sort()).toEqual([runtime, server].sort());
    counters.forEach(({ file }) => {
      expect(count(file)).toBeGreaterThan(50);
    });

    // Stop all: no shell, no runtime and no mount of it is left.
    await quitApp(c, { stopAll: true });
    for (const { pid } of shells) await expect.poll(() => isProcessAlive(pid)).toBe(false);
    await expect.poll(() => runtimesFor(userDataDir)).toEqual([]);
    await expect.poll(() => mounted(ownMount)).toBe(false);
  } finally {
    await runs.dispose();
    await bus.close();
    await repo.remove();
    await rm(work, { recursive: true, force: true });
  }
});
