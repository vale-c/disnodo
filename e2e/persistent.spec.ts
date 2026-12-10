import { readFileSync, readlinkSync } from 'node:fs';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { chords } from './keys';
import { killApp, quitApp, sameState, type LaunchedApp } from './launch';
import {
  isProcessAlive,
  keptShells,
  openFiles,
  parentOf,
  processesMentioning,
  runtimePid,
  runtimesFor,
} from './processes';
import { openTerminal, terminalText, typeInTerminal, waitForTerminal } from './ui';
import { addProject, approveRecipe, createRepo, createWorkspace, nodeCommand } from './workspace';

test.skip(process.platform !== 'linux', '/proc is read to check processes.');

const keepSessions = async ({ window: page }: LaunchedApp, on = true) => {
  expect(
    await page.evaluate((value) => window.disnodo.settings.set({ keepRunning: value }), on),
  ).toMatchObject({ ok: true });
};

const showWorkspace = (page: Page, name: string) =>
  page.getByRole('navigation').getByText(name, { exact: true }).first().click();

const ancestors = (pid: number) => {
  const found: number[] = [];
  for (let at = pid; at > 1;) found.push((at = parentOf(at)));
  return found;
};

test('sessions survive a crash and a quit, answer terminal queries meanwhile, and end with the setting off', async () => {
  test.setTimeout(120_000);
  const repo = await createRepo();
  const runs = sameState();
  try {
    const first = await runs.launch();
    const page = first.window;
    const project = await addProject(first, repo.root);
    await createWorkspace(page, project, 'Kept work');
    await showWorkspace(page, 'Kept work');

    await openTerminal(page);
    await typeInTerminal(page, 'echo "first-$$"');
    await waitForTerminal(page, /first-\d+/);
    // Turned on while a session runs: it covers that session too.
    await keepSessions(first);
    await page.keyboard.press(chords.newTerminal);
    await expect.poll(async () => (await keptShells(page)).length).toBe(2);
    await expect.poll(() => terminalText(page)).toMatch(/^bash-[\d.]+\$\s*$/);
    await typeInTerminal(page, 'echo "second-$$"');
    await waitForTerminal(page, /second-\d+/);
    const shells = await keptShells(page);

    const runtime = runtimePid(first.userDataDir);
    expect(runtimesFor(first.userDataDir)).toEqual([runtime]);
    const held = openFiles(runtime).filter(
      (target) => target.startsWith(first.userDataDir) && !target.includes('/runtime/'),
    );
    expect(held).toEqual([]);
    for (const { pid } of shells) {
      const environ = readFileSync(`/proc/${pid}/environ`, 'latin1');
      expect(environ).not.toContain('DISNODO_RUNTIME');
      expect(environ).not.toContain('ELECTRON_RUN_AS_NODE');
      expect(openFiles(pid).filter((target) => target.startsWith('socket:'))).toEqual([]);
    }

    // Asked while no window is attached, so only the runtime can answer.
    await typeInTerminal(
      page,
      `sleep 3; printf '\\033[c'; IFS= read -rs -t 5 -d c r && echo "DA-""answered" || echo "DA-missing"`,
    );
    await killApp(first);
    for (const { pid } of shells) expect(isProcessAlive(pid)).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 5_000));

    const second = await runs.launch();
    await expect.poll(() => keptShells(second.window)).toEqual(shells);
    await showWorkspace(second.window, 'Kept work');
    // A SIGKILL can lose which terminal was shown last.
    await waitForTerminal(second.window, new RegExp(`first-${shells[0]!.pid}`));
    await second.window.keyboard.press('Control+Tab');
    await waitForTerminal(second.window, new RegExp(`second-${shells[1]!.pid}`));
    await waitForTerminal(second.window, /DA-answered/);
    await typeInTerminal(second.window, 'echo "again-$$"');
    await waitForTerminal(second.window, new RegExp(`again-${shells[1]!.pid}`));
    await typeInTerminal(second.window, 'disnodo list');
    await waitForTerminal(second.window, /delegated nothing yet/);

    await quitApp(second, { answer: 1 });
    for (const { pid } of shells) expect(isProcessAlive(pid)).toBe(true);

    const third = await runs.launch();
    await expect.poll(() => keptShells(third.window)).toEqual(shells);
    expect(runtimesFor(third.userDataDir)).toEqual([runtime]);
    await keepSessions(third, false);
    await quitApp(third);
    for (const { pid } of shells) await expect.poll(() => isProcessAlive(pid)).toBe(false);
    await expect.poll(() => runtimesFor(third.userDataDir)).toEqual([]);
  } finally {
    await runs.dispose();
    await repo.remove();
  }
});

test('a recipe service keeps running through a quit, and dies with its runtime', async () => {
  test.setTimeout(120_000);
  const marker = `kept-service-${process.pid}-${Date.now()}`;
  const server = `/*${marker}*/ require('http').createServer((q, s) => s.end('kept')).listen(process.env.PORT, '127.0.0.1', () => console.log('serving ' + process.pid))`;
  const repo = await createRepo({ recipe: { run: nodeCommand(server) } });
  const runs = sameState();
  const environment = async (page: Page) =>
    (await page.evaluate(() => window.disnodo.workspaces.list()))[0]?.environment;
  const servedPort = async ({ window }: LaunchedApp) => {
    let port: number | undefined;
    await expect
      .poll(
        async () => {
          const state = await environment(window);
          return (port = state?.phase === 'running' ? state.page?.port : undefined);
        },
        { timeout: 30_000 },
      )
      .toBeDefined();
    return port;
  };
  // The server itself, not the shells that started it.
  const serverPid = () =>
    processesMentioning(marker).find((found) => {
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
    const first = await runs.launch();
    await keepSessions(first);
    const project = await addProject(first, repo.root);
    await approveRecipe(first.window, project);
    const workspace = await createWorkspace(first.window, project, 'Kept server');
    const start = (run: LaunchedApp) =>
      run.window.evaluate((id) => window.disnodo.workspaces.start(id), workspace.id);
    await start(first);
    const port = workspace.ports[0]!;
    expect(await servedPort(first)).toBe(port);
    expect(await answers(port)).toBe('kept');
    const pid = serverPid()!;
    const runtime = runtimePid(first.userDataDir);
    expect(ancestors(pid)).toContain(runtime);

    await quitApp(first, { answer: 1 });
    expect(await answers(port)).toBe('kept');
    const second = await runs.launch();
    expect(await servedPort(second)).toBe(port);
    expect(runtimesFor(second.userDataDir)).toEqual([runtime]);
    const log = await second.window.evaluate(
      (id) => window.disnodo.workspaces.output(id, 0),
      workspace.id,
    );
    expect(log.text).toContain(`serving ${pid}`);
    expect(
      await second.window.evaluate((id) => window.disnodo.workspaces.stop(id), workspace.id),
    ).toMatchObject({ ok: true });
    await expect.poll(() => isProcessAlive(pid)).toBe(false);
    await start(second);
    expect(await servedPort(second)).toBe(port);
    const restarted = serverPid()!;

    process.kill(runtime, 'SIGKILL');
    await expect.poll(() => isProcessAlive(restarted), { timeout: 15_000 }).toBe(false);
    await expect.poll(async () => (await environment(second.window))?.phase).toBe('exited');
    expect(await answers(port)).toBe('nothing');

    await start(second);
    expect(await servedPort(second)).toBe(port);
    const last = serverPid()!;
    expect(ancestors(last)).toContain(runtimePid(second.userDataDir));
    await quitApp(second, { stopAll: true });
    await expect.poll(() => isProcessAlive(last)).toBe(false);
    await expect.poll(() => runtimesFor(second.userDataDir)).toEqual([]);
    expect(await answers(port)).toBe('nothing');
  } finally {
    await runs.dispose();
    for (const pid of processesMentioning(marker)) process.kill(pid, 'SIGKILL');
    await repo.remove();
  }
});

test('with the setting off, a crash ends every session and the runtime', async () => {
  const repo = await createRepo();
  const runs = sameState();
  try {
    const run = await runs.launch();
    const project = await addProject(run, repo.root);
    await createWorkspace(run.window, project, 'Work');
    await showWorkspace(run.window, 'Work');
    await openTerminal(run.window);
    await expect.poll(async () => (await keptShells(run.window)).length).toBe(1);
    const [shell] = await keptShells(run.window);
    const runtime = runtimePid(run.userDataDir);
    await killApp(run);
    await expect.poll(() => isProcessAlive(shell!.pid)).toBe(false);
    await expect.poll(() => isProcessAlive(runtime)).toBe(false);
  } finally {
    await runs.dispose();
    await repo.remove();
  }
});

test('a runtime that cannot start says why, and starts on the next try', async () => {
  const repo = await createRepo();
  const runs = sameState();
  try {
    const run = await runs.launch();
    const project = await addProject(run, repo.root);
    const workspace = await createWorkspace(run.window, project, 'Work');
    // A file where the runtime's folder goes.
    const folder = join(run.userDataDir, 'runtime');
    await rm(folder, { recursive: true, force: true });
    await writeFile(folder, '');
    const create = () =>
      run.window.evaluate(
        (id) => window.disnodo.terminal.create({ workspaceId: id, size: { cols: 80, rows: 24 } }),
        workspace.id,
      );
    expect(await create()).toMatchObject({
      ok: false,
      error: expect.stringMatching(/could not start the process that runs terminals/),
    });
    await rm(folder);
    expect(await create()).toMatchObject({ ok: true });
    await quitApp(run, { stopAll: true });
  } finally {
    await runs.dispose();
    await repo.remove();
  }
});

test('quit and stop all ends a runtime that no longer answers, and everything it ran', async () => {
  const repo = await createRepo();
  const runs = sameState();
  try {
    const run = await runs.launch();
    await keepSessions(run);
    const project = await addProject(run, repo.root);
    await createWorkspace(run.window, project, 'Kept work');
    await showWorkspace(run.window, 'Kept work');
    await openTerminal(run.window);
    await expect.poll(async () => (await keptShells(run.window)).length).toBe(1);
    const [shell] = await keptShells(run.window);
    const runtime = runtimePid(run.userDataDir);
    // Stuck: it holds its socket and sessions, and answers nothing, not even SIGTERM.
    process.kill(runtime, 'SIGSTOP');
    await quitApp(run, { stopAll: true });
    await expect.poll(() => isProcessAlive(runtime)).toBe(false);
    await expect.poll(() => isProcessAlive(shell!.pid)).toBe(false);
  } finally {
    await runs.dispose();
    await repo.remove();
  }
});
