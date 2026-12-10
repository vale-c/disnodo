import { cpSync, readFileSync, readlinkSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, test } from '@playwright/test';
import { killApp, quitApp, sameState } from './launch';
import { isProcessAlive, keptShells, runtimePid, runtimesFor } from './processes';
import { openTerminal, typeInTerminal, waitForTerminal } from './ui';
import { addProject, createRepo, createWorkspace } from './workspace';

// Needs two packaged builds, B newer than A, as `electron-builder --dir` leaves them:
// DISNODO_TEST_BUILD=release-a/linux-unpacked DISNODO_TEST_BUILD_NEXT=release-b/linux-unpacked pnpm playwright test e2e/update.spec.ts

const first = process.env['DISNODO_TEST_BUILD'];
const next = process.env['DISNODO_TEST_BUILD_NEXT'];
test.skip(!first || !next, 'Set DISNODO_TEST_BUILD and DISNODO_TEST_BUILD_NEXT.');

const busy = 4;

const count = (file: string) => {
  try {
    return Number(readFileSync(file, 'utf8').trim());
  } catch {
    return 0;
  }
};

test('sessions run on through a crash and an update to a newer version folder', async () => {
  test.setTimeout(300_000);
  // Beside build A, never in /tmp: each copy is a whole app.
  const work = await mkdtemp(join(dirname(first!), 'update-'));
  // Installed as scripts/install.sh installs them: one folder per version.
  const versionA = join(work, 'versions', 'a');
  const versionB = join(work, 'versions', 'b');
  cpSync(first!, versionA, { recursive: true });
  cpSync(next!, versionB, { recursive: true });
  const userDataDir = join(work, 'state');
  const repo = await createRepo();
  const a = sameState({}, { executable: join(versionA, 'disnodo'), userDataDir });
  const b = sameState({}, { executable: join(versionB, 'disnodo'), userDataDir });
  try {
    const one = await a.launch();
    expect(await one.app.evaluate(({ app }) => app.isPackaged)).toBe(true);
    expect(
      await one.window.evaluate(() => window.disnodo.settings.set({ keepRunning: true })),
    ).toMatchObject({ ok: true });
    const project = await addProject(one, repo.root);
    const workspace = await createWorkspace(one.window, project, 'Kept work');
    await one.window.getByRole('navigation').getByText('Kept work', { exact: true }).click();
    await openTerminal(one.window);
    for (let n = 1; n < busy; n++) {
      const created = await one.window.evaluate(
        (id) => window.disnodo.terminal.create({ workspaceId: id, size: { cols: 100, rows: 30 } }),
        workspace.id,
      );
      expect(created.ok).toBe(true);
    }
    await expect.poll(async () => (await keptShells(one.window)).length).toBe(busy);
    const shells = await keptShells(one.window);
    const counters = shells.slice(1).map(({ id }, n) => ({ id, file: join(work, `count-${n}`) }));
    for (const { id, file } of counters) {
      await one.window.evaluate(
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

    const runtime = runtimePid(userDataDir);
    expect(runtimesFor(userDataDir)).toEqual([runtime]);
    expect(readlinkSync(`/proc/${runtime}/exe`)).toBe(join(versionA, 'disnodo'));
    const cgroup = (pid: number) => readFileSync(`/proc/${pid}/cgroup`, 'utf8').trim();
    expect(cgroup(runtime)).toMatch(/\/disnodo-runtime-[0-9a-f]+\.scope$/);
    expect(cgroup(runtime)).not.toBe(cgroup(one.app.process().pid!));
    for (const { pid } of shells) expect(cgroup(pid)).toBe(cgroup(runtime));

    // Asked while no window is attached, so only the runtime can answer.
    await typeInTerminal(
      one.window,
      `sleep 3; printf '\\033[c'; IFS= read -rs -t 5 -d c r && echo "DA-""answered" || echo "DA-missing"`,
    );
    await killApp(one);
    for (const { pid } of shells) expect(isProcessAlive(pid)).toBe(true);
    const detached = counters.map(({ file }) => count(file));
    await new Promise((resolve) => setTimeout(resolve, 5_000));
    counters.forEach(({ file }, n) => {
      expect(count(file)).toBeGreaterThan(detached[n]! + 20);
    });

    // The newer version takes over the runtime that holds the sessions, rather than replacing it.
    const two = await b.launch();
    await expect.poll(() => keptShells(two.window)).toEqual(shells);
    await two.window.getByRole('navigation').getByText('Kept work', { exact: true }).click();
    await waitForTerminal(two.window, /DA-answered/);
    await typeInTerminal(two.window, 'echo "again-$$"');
    await waitForTerminal(two.window, new RegExp(`again-${shells[0]!.pid}`));
    const more = await two.window.evaluate(
      (id) => window.disnodo.terminal.create({ workspaceId: id, size: { cols: 100, rows: 30 } }),
      workspace.id,
    );
    expect(more.ok).toBe(true);
    await expect.poll(async () => (await keptShells(two.window)).length).toBe(busy + 1);
    expect(runtimesFor(userDataDir)).toEqual([runtime]);

    await quitApp(two, { stopAll: true });
    for (const { pid } of shells) await expect.poll(() => isProcessAlive(pid)).toBe(false);
    await expect.poll(() => runtimesFor(userDataDir)).toEqual([]);

    // With nothing held, the next session starts a runtime of the newer version.
    const three = await b.launch();
    await three.window.getByRole('navigation').getByText('Kept work', { exact: true }).click();
    await openTerminal(three.window);
    expect(readlinkSync(`/proc/${runtimePid(userDataDir)}/exe`)).toBe(join(versionB, 'disnodo'));
    await quitApp(three, { stopAll: true });
    await expect.poll(() => runtimesFor(userDataDir)).toEqual([]);
  } finally {
    await a.dispose();
    await b.dispose();
    await repo.remove();
    await rm(work, { recursive: true, force: true });
  }
});
