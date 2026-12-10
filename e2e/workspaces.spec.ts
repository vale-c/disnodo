import { execFileSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { ProjectInfo, WorkspaceInfo } from '../src/shared/workspace';
import { launchApp, type LaunchedApp } from './launch';
import { answerConfirmations, askedConfirmations } from './quit-helpers';
import {
  evaluateInPreview,
  previewVisible,
  showPreviewTab,
  processesMentioning,
  waitForPreview,
} from './preview-helpers';
import { terminalText, testShellEnv, typeInTerminal, waitForTerminal } from './terminal-helpers';
import {
  addProject,
  approveRecipe,
  choose,
  createRepo,
  createWorkspace,
  openTerminal,
  viteCommand,
  type FixtureRepo,
} from './workspace';

const run = (page: Page) => page.getByRole('region', { name: 'Workspace panel' });
/** The header's control for the workspace's service. */
const service = (page: Page) => page.getByRole('group', { name: 'Service' });
/** How the project runs, open beside the header's Run. */
const runSetup = (page: Page) => page.getByRole('dialog', { name: /^How .+ runs$/ });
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

const branches = (root: string) =>
  execFileSync('git', ['branch', '--format=%(refname:short)'], { cwd: root, encoding: 'utf8' })
    .split('\n')
    .filter(Boolean);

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
  await page.getByRole('button', { name: /^Open a folder/ }).click();

  // Naming says what creating will make, before anything is made. Agents found on this
  // machine's PATH would make the form a task's, so it is set to start none.
  if ((await page.evaluate(() => window.disnodo.workspaces.agents())).length > 0) {
    await choose(page, 'Agent', 'No agent');
  }
  const name = page.getByRole('textbox', { name: 'Workspace name' });
  await expect(name).toBeFocused();
  await expect(page.getByRole('button', { name: /^Create workspace/ })).toBeDisabled();
  await name.fill('Fix login');
  const form = page.getByRole('form', { name: 'New task' });
  const [project] = await projects(page);
  // macOS's temporary folder is a symlink; the app shows the real path.
  expect(project?.displayRoot).toBe(realpathSync(repo.root));
  await expect(form).toContainText('New branch from main');
  await expect(
    form.getByTitle(`${launched.userDataDir}/workspaces/${project!.name}/fix-login`),
  ).toHaveText('fix-login');
  await expect(form).not.toContainText('Starts the service.');
  // Nothing beside the form asks about running the project before there is work.
  await expect(run(page)).toHaveCount(0);

  await name.press('Enter');
  await page.getByRole('group', { name: 'Start a session' }).waitFor();
  const [workspace] = await workspaces(page);
  expect(workspace).toMatchObject({ name: 'Fix login', branch: 'fix-login', archived: false });
  expect(workspace?.environment).toEqual({ phase: 'idle' });
  const worktree = worktreeOf(launched, project!, workspace!);

  // The dock opens on its list of tools. Run asks how the project runs the first time, and
  // nothing runs before approval.
  await expect(run(page).getByRole('list', { name: 'Open' })).toBeVisible();
  await service(page).getByRole('button', { name: 'Run service' }).click();
  await expect(runSetup(page)).toContainText('Nothing runs until you approve it.');
  const created = Date.now();
  await runSetup(page).getByRole('button', { name: 'Approve and run' }).click();
  await expect(runSetup(page)).toHaveCount(0);
  const port = await waitForPage(page, 'Fix login');
  // The service comes up in place: the header says where, and the dock stays where it was.
  await expect(service(page)).toContainText(`localhost:${port}`);
  await expect(run(page).getByRole('list', { name: 'Open' })).toBeVisible();
  await waitForPreview(page);
  test
    .info()
    .annotations.push({ type: 'approve to page', description: `${Date.now() - created} ms` });
  // The page is the one this workspace's service serves, on its leased port.
  expect(port).toBe(workspace!.ports[0]);
  await expect(run(page).getByRole('textbox', { name: 'Address' })).toHaveValue(
    `localhost:${port}`,
  );
  expect(await previewVisible(app)).toBe(true);

  // A terminal opens in the worktree, not in the project's checkout.
  await openTerminal(page);
  await typeInTerminal(page, 'pwd');
  await expect.poll(() => terminalText(page)).toContain(worktree);

  // Stopping ends every process of the service; stopping again is harmless.
  await service(page).getByRole('button', { name: 'Stop service' }).click();
  await expect(service(page).getByRole('button', { name: 'Run service' })).toBeVisible();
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

test('a recipe changed on disk runs only after it is approved again', async () => {
  const mode = `e2e-changed-${process.pid}`;
  repo = await createRepo({ app: true, recipe: { run: viteCommand({ mode }) } });
  launched = await launchApp(testShellEnv);
  const page = launched.window;
  const project = await addProject(launched, repo.root);
  await approveRecipe(page, project);
  const workspace = await createWorkspace(page, project, 'Changing');
  await waitForPage(page, 'Changing');
  await service(page).getByRole('button', { name: 'Stop service' }).click();
  await expect(service(page).getByRole('button', { name: 'Run service' })).toBeVisible();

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
  await expect(service(page)).toContainText('Recipe needs review');
  await expect(service(page).getByRole('button', { name: 'Run service' })).toHaveCount(0);
  const ran = join(worktreeOf(launched, project, workspace), 'changed-recipe-ran');
  expect(existsSync(ran)).toBe(false);
  expect(processesMentioning(mode)).toEqual([]);

  await service(page)
    .getByRole('button', { name: /Recipe needs review/ })
    .click();
  await expect(runSetup(page)).toContainText('The recipe changed');
  await runSetup(page).getByRole('button', { name: 'Approve and run' }).click();
  await waitForPage(page, 'Changing');
  expect(existsSync(ran)).toBe(true);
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

test('a package manager missing from the login shell’s PATH is named, with the fix', async () => {
  const bin = await mkdtemp(join(tmpdir(), 'disnodo-bin-'));
  leftovers.push(bin);
  // The login shell's PATH has Git and what the supervisor runs, so the project's pnpm is missing.
  for (const tool of ['git', 'sh', 'sleep']) {
    const file = execFileSync('sh', ['-c', `command -v ${tool}`])
      .toString()
      .trim();
    await symlink(file, join(bin, tool));
  }
  await writeFile(
    join(bin, 'login-shell'),
    `#!/bin/sh\nPATH='${bin}'; export PATH\nexec '${testShellEnv.SHELL}' "$@"\n`,
  );
  await chmod(join(bin, 'login-shell'), 0o755);
  repo = await createRepo();
  await writeFile(join(repo.root, 'package.json'), JSON.stringify({ scripts: { dev: 'vite' } }));
  await writeFile(join(repo.root, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\n");
  launched = await launchApp({ ...testShellEnv, SHELL: join(bin, 'login-shell') });
  const { app, window: page } = launched;
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] });
  }, repo.root);
  await page.getByRole('button', { name: /^Open a folder/ }).click();

  await page.getByRole('textbox', { name: 'Workspace name' }).fill('Install');
  await page.getByRole('textbox', { name: 'Workspace name' }).press('Enter');
  await page.getByRole('group', { name: 'Start a session' }).waitFor();

  // The suggested recipe says what is missing and why, and approving stays open.
  await service(page).getByRole('button', { name: 'Run service' }).click();
  const note = runSetup(page).getByRole('note', { name: 'pnpm not found' });
  await expect(note).toContainText('The project has pnpm-lock.yaml.');
  await expect(note).toContainText('Install pnpm.');

  // Setup fails with the missing command named, not a bare exit code.
  await runSetup(page).getByRole('button', { name: 'Approve and run' }).click();
  await expect
    .poll(async () => (await environmentOf(page, 'Install'))?.phase, { timeout: 15_000 })
    .toBe('setup-failed');
  expect(await environmentOf(page, 'Install')).toMatchObject({
    exit: { code: 127 },
    missing: { command: 'pnpm', source: { kind: 'output' } },
  });
  await showPreviewTab(page);
  await expect(run(page).getByRole('note', { name: 'pnpm not found' })).toContainText(
    'Install pnpm.',
  );
  await expect(run(page)).toContainText('Exited with code 127: pnpm isn’t on the PATH');
});
