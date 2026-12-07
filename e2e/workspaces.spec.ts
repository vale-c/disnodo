import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import type { ProjectInfo, WorkspaceInfo } from '../src/shared/workspace';
import { launchApp, type LaunchedApp } from './launch';
import {
  evaluateInPreview,
  previewVisible,
  processesMentioning,
  waitForPreview,
} from './preview-helpers';
import { terminalText, testShellEnv, typeInTerminal, waitForTerminal } from './terminal-helpers';
import {
  addProject,
  approveRecipe,
  createRepo,
  createWorkspace,
  openTerminal,
  viteCommand,
  type FixtureRepo,
} from './workspace';

const run = (page: Page) => page.getByRole('region', { name: 'Run' });
const sidebarItem = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name }).first();
const workspaces = (page: Page): Promise<WorkspaceInfo[]> =>
  page.evaluate(() => window.disnodo.workspaces.list());
const projects = (page: Page): Promise<ProjectInfo[]> =>
  page.evaluate(() => window.disnodo.workspaces.projects());
const environmentOf = async (page: Page, name: string) =>
  (await workspaces(page)).find((workspace) => workspace.name === name)?.environment;
const previewTarget = async (page: Page) =>
  (await page.evaluate(() => window.disnodo.preview.state()))?.target ?? null;
const worktreeOf = (launched: LaunchedApp, project: ProjectInfo, workspace: WorkspaceInfo) =>
  join(launched.userDataDir, 'workspaces', project.name, workspace.branch);

/** Waits until the workspace's service serves a page, and returns its port. */
async function waitForPage(page: Page, name: string): Promise<number> {
  let port = 0;
  await expect
    .poll(
      async () => {
        const environment = await environmentOf(page, name);
        port = environment?.phase === 'running' ? (environment.page?.port ?? 0) : 0;
        return port;
      },
      { message: `${name} never served a page`, timeout: 30_000 },
    )
    .toBeGreaterThan(0);
  return port;
}

/** Answers every confirmation with the button at `response`, recording what was asked. */
const answerConfirmations = (app: ElectronApplication, response: number) =>
  app.evaluate(({ dialog }, answer) => {
    const asked: string[] = [];
    (globalThis as { asked?: string[] }).asked = asked;
    dialog.showMessageBox = (...args: unknown[]) => {
      asked.push((args.at(-1) as Electron.MessageBoxOptions).message);
      return Promise.resolve({ response: answer, checkboxChecked: false });
    };
  }, response);
const askedConfirmations = (app: ElectronApplication) =>
  app.evaluate(() => (globalThis as { asked?: string[] }).asked ?? []);

const branches = (root: string) =>
  execFileSync('git', ['branch', '--format=%(refname:short)'], { cwd: root, encoding: 'utf8' })
    .split('\n')
    .filter(Boolean);

/** Kills the service's own processes from outside, as a crash would, sparing its shells. */
function killService(marker: string): void {
  for (const pid of processesMentioning(marker)) {
    let name: string;
    try {
      name = execFileSync('ps', ['-o', 'comm=', '-p', String(pid)], { encoding: 'utf8' });
    } catch {
      continue; // Already gone.
    }
    if (!/^(ba|da)?sh$/.test(name.trim())) process.kill(pid, 'SIGKILL');
  }
}

function listen(server: Server, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
}

async function freePort(): Promise<number> {
  const server = createServer();
  await listen(server, 0);
  const address = server.address();
  await new Promise((resolve) => server.close(resolve));
  if (address === null || typeof address === 'string') throw new Error('No port');
  return address.port;
}

let repo: FixtureRepo | undefined;
let launched: LaunchedApp | undefined;
const leftovers: string[] = [];

test.afterEach(async () => {
  try {
    await launched?.close();
  } finally {
    await repo?.remove();
    for (const path of leftovers.splice(0)) await rm(path, { recursive: true, force: true });
    launched = undefined;
    repo = undefined;
  }
});

test('a folder becomes a running workspace through the window, and stops, archives and restores safely @smoke', async () => {
  test.setTimeout(90_000);
  const mode = `e2e-flow-${process.pid}`;
  repo = await createRepo({ app: true, recipe: { run: viteCommand({ mode }) } });
  await mkdir(join(repo.root, 'docs'));
  launched = await launchApp(testShellEnv);
  const { app, window: page } = launched;

  // A folder inside the repository adds the repository.
  await app.evaluate(
    ({ dialog }, path) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] });
    },
    join(repo.root, 'docs'),
  );
  await page.getByRole('button', { name: 'Choose folder…' }).click();

  // Naming says what creating will make, before anything is made.
  const name = page.getByRole('textbox', { name: 'Workspace name' });
  await expect(name).toBeFocused();
  await expect(page.getByRole('button', { name: /^Create workspace/ })).toBeDisabled();
  await name.fill('Fix login');
  const form = page.getByRole('form', { name: 'New workspace' });
  const [project] = await projects(page);
  expect(project?.displayRoot).toBe(repo.root);
  await expect(form).toContainText('fix-login from main');
  await expect(form).toContainText(`${launched.userDataDir}/workspaces/${project!.name}/fix-login`);
  await expect(form).toContainText('Nothing runs until you approve the recipe.');

  // The recipe is reviewed where it will run, and nothing runs before approval.
  await expect(run(page)).toContainText('Nothing runs until you approve it.');
  await run(page).getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(form).toContainText('Starts the service.');

  const created = Date.now();
  await name.press('Enter');
  await page.getByRole('group', { name: 'Start a session' }).waitFor();
  const [workspace] = await workspaces(page);
  expect(workspace).toMatchObject({ name: 'Fix login', branch: 'fix-login', archived: false });
  const worktree = worktreeOf(launched, project!, workspace!);
  const port = await waitForPage(page, 'Fix login');
  await waitForPreview(page);
  test
    .info()
    .annotations.push({ type: 'create to page', description: `${Date.now() - created} ms` });
  // The page is the one this workspace's service serves, on its leased port.
  expect(port).toBe(workspace!.ports[0]);
  await expect(run(page)).toContainText(`localhost:${port}`);
  expect(await previewVisible(app)).toBe(true);

  // A terminal opens in the worktree, not in the project's checkout.
  await openTerminal(page);
  await typeInTerminal(page, 'pwd');
  await expect.poll(() => terminalText(page)).toContain(worktree);

  // Stopping ends every process of the service; stopping again is harmless.
  await run(page).getByRole('button', { name: 'Stop service' }).click();
  await expect(run(page)).toContainText('Not running');
  await expect.poll(() => processesMentioning(mode)).toEqual([]);
  await expect.poll(() => previewVisible(app)).toBe(false);
  expect(
    await page.evaluate((id) => window.disnodo.workspaces.stop(id), workspace!.id),
  ).toMatchObject({ ok: true });

  // Archiving asks before it ends a running job, and keeps every file.
  await typeInTerminal(page, 'echo kept > notes.txt; sleep 30');
  await expect.poll(() => existsSync(join(worktree, 'notes.txt'))).toBe(true);
  await answerConfirmations(app, 0);
  await sidebarItem(page, 'Archive Fix login').click();
  await expect
    .poll(() => askedConfirmations(app))
    .toEqual(['Archive Fix login with sleep running?']);
  await expect(page.getByText('Archived. Its worktree, branch and files are kept')).toBeVisible();
  // The notice offers the way back, and does not call it an undo.
  const archived = page.getByRole('status');
  await expect(archived).toContainText('Archived Fix login');
  await expect(archived).not.toContainText(/undo/i);
  expect(await page.evaluate(() => window.disnodo.terminal.list())).toEqual([]);
  expect((await workspaces(page))[0]?.archived).toBe(true);
  expect(await readFile(join(worktree, 'notes.txt'), 'utf8')).toBe('kept\n');
  expect(branches(repo.root)).toContain('fix-login');

  // Restoring brings it back without starting anything.
  await archived.getByRole('button', { name: 'Restore workspace' }).click();
  await expect(page.getByRole('group', { name: 'Start a session' })).toBeVisible();
  expect(await environmentOf(page, 'Fix login')).toEqual({ phase: 'idle' });
  expect(processesMentioning(mode)).toEqual([]);
});

test('adding a repository again, or from one of its worktrees, selects the same project; other folders are refused', async () => {
  repo = await createRepo({ app: true });
  launched = await launchApp(testShellEnv);
  const project = await addProject(launched, repo.root);
  const workspace = await createWorkspace(launched.window, project, 'Elsewhere');
  expect((await addProject(launched, repo.root)).id).toBe(project.id);
  expect((await addProject(launched, worktreeOf(launched, project, workspace))).id).toBe(
    project.id,
  );
  expect(await projects(launched.window)).toHaveLength(1);

  const plain = await mkdtemp(join(tmpdir(), 'disnodo-plain-'));
  leftovers.push(plain);
  await launched.app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] });
  }, plain);
  expect(await launched.window.evaluate(() => window.disnodo.workspaces.addProject())).toEqual({
    ok: false,
    error: `${plain} is not inside a Git repository`,
  });
});

test('a failed setup shows its output and starts nothing, and Retry runs it again', async () => {
  const mode = `e2e-setup-${process.pid}`;
  repo = await createRepo({
    app: true,
    recipe: {
      setup: 'test -f ready || { echo "ready is missing" >&2; exit 3; }',
      run: viteCommand({ mode }),
    },
  });
  launched = await launchApp(testShellEnv);
  const page = launched.window;
  const project = await addProject(launched, repo.root);
  await approveRecipe(page, project);
  const workspace = await createWorkspace(page, project, 'Setup fails');
  await expect(run(page)).toContainText('Setup exited with code 3.');
  await expect(run(page).getByRole('log', { name: 'Output' })).toContainText('ready is missing');
  expect(processesMentioning(mode)).toEqual([]);

  await writeFile(join(worktreeOf(launched, project, workspace), 'ready'), '');
  await run(page).getByRole('button', { name: 'Retry' }).click();
  await waitForPage(page, 'Setup fails');
});

test('a recipe changed on disk runs only after it is approved again', async () => {
  const mode = `e2e-changed-${process.pid}`;
  repo = await createRepo({ app: true, recipe: { run: viteCommand({ mode }) } });
  launched = await launchApp(testShellEnv);
  const page = launched.window;
  const project = await addProject(launched, repo.root);
  await approveRecipe(page, project);
  const workspace = await createWorkspace(page, project, 'Changing');
  await waitForPage(page, 'Changing');
  await run(page).getByRole('button', { name: 'Stop service' }).click();
  await expect(run(page)).toContainText('Not running');

  await writeFile(
    join(repo.root, '.disnodo/environment.json'),
    JSON.stringify({ run: `touch changed-recipe-ran && ${viteCommand({ mode })}` }),
  );
  // Every change event makes the window read recipes again, so it may or may not
  // still show the approved one and its Start button. Ask for the start that
  // button asks for: the runtime refuses whatever the window shows, and the
  // window then shows the change.
  const refused = await page.evaluate((id) => window.disnodo.workspaces.start(id), workspace.id);
  expect(refused).toEqual({ ok: true, value: 'needs-approval' });
  await expect(run(page)).toContainText('The recipe changed');
  await expect(run(page).getByRole('button', { name: 'Start service' })).toBeDisabled();
  const ran = join(worktreeOf(launched, project, workspace), 'changed-recipe-ran');
  expect(existsSync(ran)).toBe(false);
  expect(processesMentioning(mode)).toEqual([]);

  await run(page).getByRole('button', { name: 'Approve and start' }).click();
  await waitForPage(page, 'Changing');
  expect(existsSync(ran)).toBe(true);
});

test('the approval form shows a long command in full, with Approve within reach', async () => {
  const setup = `${Array.from({ length: 100 }, (_, step) => `echo step-${step}`).join(' && ')} && echo done`;
  repo = await createRepo({ recipe: { setup, run: 'true' } });
  launched = await launchApp(testShellEnv);
  const { app, window: page } = launched;
  await app.evaluate(({ BrowserWindow, dialog }, path) => {
    BrowserWindow.getAllWindows()[0]?.setContentSize(1280, 600);
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] });
  }, repo.root);
  await page.getByRole('button', { name: 'Choose folder…' }).click();

  const field = run(page).getByRole('textbox', { name: /^Setup/ });
  await expect(field).toHaveValue(setup);
  // The field grows to fit the command instead of scrolling any of it out of sight.
  expect(await field.evaluate((element) => element.scrollHeight <= element.clientHeight)).toBe(
    true,
  );
  // The form is taller than the window, and the wheel scrolls it to Approve.
  const approve = run(page).getByRole('button', { name: 'Approve', exact: true });
  await expect(approve).not.toBeInViewport();
  await field.hover();
  await page.mouse.wheel(0, 5_000);
  await expect(approve).toBeInViewport();
});

test('two workspaces each preview their own service, without sharing cookies', async () => {
  test.setTimeout(90_000);
  repo = await createRepo({ app: true, recipe: { run: viteCommand() } });
  launched = await launchApp(testShellEnv);
  const { app, window: page } = launched;
  const project = await addProject(launched, repo.root);
  await approveRecipe(page, project);
  await createWorkspace(page, project, 'Alpha');
  await createWorkspace(page, project, 'Beta');
  const alpha = await waitForPage(page, 'Alpha');
  const beta = await waitForPage(page, 'Beta');
  expect(alpha).not.toBe(beta);

  const select = async (name: string, port: number) => {
    await sidebarItem(page, name).click();
    await expect.poll(() => previewTarget(page)).toBe(`http://localhost:${port}/`);
    await waitForPreview(page);
  };
  await select('Alpha', alpha);
  await evaluateInPreview(app, `document.cookie = 'who=alpha; max-age=3600'`);
  await select('Beta', beta);
  expect(await evaluateInPreview(app, 'document.cookie')).toBe('');
  await select('Alpha', alpha);
  expect(await evaluateInPreview(app, 'document.cookie')).toBe('who=alpha');
});

test('a service that ignores PORT still gets its own preview, which clears as soon as it exits', async () => {
  const mode = `e2e-fixed-${process.pid}`;
  const fixed = await freePort();
  repo = await createRepo({
    app: true,
    recipe: { run: viteCommand({ mode, port: String(fixed) }) },
  });
  launched = await launchApp(testShellEnv);
  const { app, window: page } = launched;
  const project = await addProject(launched, repo.root);
  await approveRecipe(page, project);
  const workspace = await createWorkspace(page, project, 'Fixed port');
  expect(workspace.ports).not.toContain(fixed);
  expect(await waitForPage(page, 'Fixed port')).toBe(fixed);
  await waitForPreview(page);

  const killed = Date.now();
  killService(mode);
  await expect.poll(() => previewTarget(page), { timeout: 2_000 }).toBeNull();
  test.info().annotations.push({
    type: 'exit to preview cleared',
    description: `${Date.now() - killed} ms`,
  });
  await expect(run(page)).toContainText('The service exited with code 137.');
  await expect.poll(() => previewVisible(app)).toBe(false);
  await run(page).getByRole('button', { name: 'Start again' }).click();
  await waitForPage(page, 'Fixed port');
});

test('a port held by another program is reported, and the service starts once it is free', async () => {
  repo = await createRepo({ app: true, recipe: { run: viteCommand() } });
  launched = await launchApp(testShellEnv);
  const page = launched.window;
  const project = await addProject(launched, repo.root);
  const workspace = await createWorkspace(page, project, 'Busy');
  const port = workspace.ports[0]!;
  const squatter = createServer((_request, response) => response.end('not yours'));
  await listen(squatter, port);
  try {
    await approveRecipe(page, project);
    await run(page).getByRole('button', { name: 'Start', exact: true }).click();
    await expect(run(page)).toContainText(`Another program is using port ${port}.`);
    expect(await previewTarget(page)).toBeNull();
  } finally {
    await new Promise((resolve) => squatter.close(resolve));
  }
  await run(page).getByRole('button', { name: 'Start', exact: true }).click();
  expect(await waitForPage(page, 'Busy')).toBe(port);
});

test('after a crash nothing starts by itself, everything else is kept, and a deleted worktree can be forgotten @smoke', async () => {
  test.setTimeout(90_000);
  const mode = `e2e-crash-${process.pid}`;
  repo = await createRepo({ app: true, recipe: { run: viteCommand({ mode }) } });
  const first = await launchApp(testShellEnv, { keepUserData: true });
  launched = first;
  leftovers.push(first.userDataDir);
  const project = await addProject(first, repo.root);
  await approveRecipe(first.window, project);
  await createWorkspace(first.window, project, 'Survives');
  await createWorkspace(first.window, project, 'Deleted outside');
  await waitForPage(first.window, 'Survives');
  await waitForPage(first.window, 'Deleted outside');
  const before = await workspaces(first.window);
  process.kill(first.app.process().pid!, 'SIGKILL');
  // close() reports the SIGKILL as a failure.
  await first.close().catch(() => undefined);
  launched = undefined;
  // The services' supervisors end them once the runtime is gone.
  await expect.poll(() => processesMentioning(mode), { timeout: 15_000 }).toEqual([]);

  const deleted = before.find((workspace) => workspace.name === 'Deleted outside')!;
  await rm(join(first.userDataDir, 'workspaces', project.name, deleted.branch), {
    recursive: true,
  });

  launched = await launchApp(testShellEnv, { userDataDir: first.userDataDir });
  const page = launched.window;
  await expect(sidebarItem(page, 'Deleted outside')).toContainText('missing');
  const after = await workspaces(page);
  expect(after.map(({ id, ports, environment }) => ({ id, ports, environment }))).toEqual(
    before.map(({ id, ports }) => ({ id, ports, environment: { phase: 'idle' } })),
  );
  expect((await projects(page))[0]?.recipe.kind).toBe('approved');
  await page.waitForTimeout(1_000);
  expect(processesMentioning(mode)).toEqual([]);

  await sidebarItem(page, 'Deleted outside').click();
  await expect(page.getByText('Its folder is gone')).toBeVisible();
  await page.getByRole('button', { name: 'Forget workspace' }).click();
  await expect(sidebarItem(page, 'Deleted outside')).toHaveCount(0);
  expect(branches(repo.root)).toContain(deleted.branch);
});

test('agents and services find commands that only the login shell puts on PATH', async () => {
  const bin = await mkdtemp(join(tmpdir(), 'disnodo-bin-'));
  leftovers.push(bin);
  const script = async (file: string, body: string) => {
    await writeFile(join(bin, file), `#!/bin/sh\n${body}\n`);
    await chmod(join(bin, file), 0o755);
  };
  const agent = join(process.cwd(), 'e2e/fixtures/status-agent.mjs');
  await script('claude', `exec '${process.execPath}' '${agent}'`);
  await script('fixture-serve', viteCommand());
  // The app starts without bin on PATH; only its login shell adds it.
  await script(
    'login-shell',
    `PATH='${bin}':"$PATH"; export PATH\nexec '${testShellEnv.SHELL}' "$@"`,
  );
  repo = await createRepo({ app: true, recipe: { run: 'fixture-serve' } });
  launched = await launchApp({ ...testShellEnv, SHELL: join(bin, 'login-shell') });
  const page = launched.window;
  const project = await addProject(launched, repo.root);
  await approveRecipe(page, project);
  await createWorkspace(page, project, 'Tools');
  await waitForPage(page, 'Tools');

  await openTerminal(page, 'Claude Code');
  await waitForTerminal(page, /status protocol supported/);
  await expect(page.getByRole('list', { name: 'Tools sessions' })).toContainText('Claude Code');
  // When the agent exits, its terminal stays open as a shell in the worktree.
  await typeInTerminal(page, 'quit');
  await waitForTerminal(page, /bye/);
  await typeInTerminal(page, 'command -v claude');
  await waitForTerminal(page, new RegExp(`${bin}/claude`));
});
