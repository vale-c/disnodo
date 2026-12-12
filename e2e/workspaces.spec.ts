import { execFileSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { ProjectInfo, WorkspaceInfo } from '../src/shared/workspace';
import {
  answerConfirmations,
  askedConfirmations,
  killApp,
  launchApp,
  testShellEnv,
  type LaunchedApp,
} from './launch';
import {
  evaluateInPreview,
  previewVisible,
  showPreviewTab,
  waitForPreview,
} from './preview-helpers';
import { processesMentioning } from './processes';
import { openTerminal, terminalText, typeInTerminal } from './ui';
import {
  addProject,
  approveRecipe,
  choose,
  createRepo,
  createWorkspace,
  viteCommand,
  type FixtureRepo,
} from './workspace';

const run = (page: Page) => page.getByRole('region', { name: 'Dock' });
const service = (page: Page) => page.getByRole('group', { name: 'Service' });
const runSetup = (page: Page) => page.getByRole('dialog', { name: /^How .+ runs$/ });
const sidebarItem = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Tasks' }).getByRole('button', { name }).first();
const workspaces = (page: Page): Promise<WorkspaceInfo[]> =>
  page.evaluate(() => window.disnodo.workspaces.list());
const projects = (page: Page): Promise<ProjectInfo[]> =>
  page.evaluate(() => window.disnodo.workspaces.projects());
const environmentOf = async (page: Page, name: string) =>
  (await workspaces(page)).find((workspace) => workspace.name === name)?.environment;
const previewTarget = async (page: Page) =>
  (await page.evaluate(() => window.disnodo.preview.state()))?.target ?? null;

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
  launched = await launchApp();
  const { app, window: page } = launched;

  await app.evaluate(
    ({ dialog }, path) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] });
    },
    join(repo.root, 'docs'),
  );
  await page.getByRole('button', { name: 'Add project' }).click();
  await page.getByRole('option', { name: /^Local folder/ }).click();

  // Agents found on this machine's PATH would make the form a task's.
  if ((await page.evaluate(() => window.disnodo.workspaces.agents())).length > 0) {
    await choose(page, 'Agent', 'Choose an agent later');
  }
  const name = page.getByRole('textbox', { name: 'Task name' });
  await expect(name).toBeFocused();
  await expect(page.getByRole('button', { name: /^Create task/ })).toBeDisabled();
  await name.fill('Fix login');
  const form = page.getByRole('form', { name: 'New task' });
  const [project] = await projects(page);
  expect(project?.displayRoot.replace(/^~\//, `${homedir()}/`)).toBe(realpathSync(repo.root));
  await expect(form).toContainText('New branch from main');
  await expect(form).not.toContainText('Starts the service.');
  await expect(run(page)).toHaveCount(0);

  await name.press('Enter');
  await page.getByRole('group', { name: 'Start an agent or a terminal' }).waitFor();
  const [workspace] = await workspaces(page);
  expect(workspace).toMatchObject({ name: 'Fix login', branch: 'fix-login', archived: false });
  expect(workspace?.environment).toEqual({ phase: 'idle' });
  const worktree = workspace!.path;

  await expect(page.getByRole('button', { name: /^Show dock/ })).toBeVisible();
  await service(page).getByRole('button', { name: 'Run service' }).click();
  await expect(runSetup(page)).toContainText('Nothing runs until you approve it.');
  const created = Date.now();
  await runSetup(page).getByRole('button', { name: 'Approve and run' }).click();
  await expect(runSetup(page)).toHaveCount(0);
  const port = await waitForPage(page, 'Fix login');
  await expect(service(page)).toContainText(`localhost:${port}`);
  // Run opened the dock on the Browser.
  await expect(page.getByRole('button', { name: /^Show dock/ })).toBeHidden();
  await expect(run(page).getByRole('tab', { name: /^Browser/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await waitForPreview(page);
  test
    .info()
    .annotations.push({ type: 'approve to page', description: `${Date.now() - created} ms` });
  expect(port).toBe(workspace!.ports[0]);
  await expect(run(page).getByRole('textbox', { name: 'Address' })).toHaveValue(
    `localhost:${port}`,
  );
  expect(await previewVisible(app)).toBe(true);

  await openTerminal(page);
  await typeInTerminal(page, 'pwd');
  await expect.poll(() => terminalText(page)).toContain(worktree);

  await service(page).getByRole('button', { name: 'Stop service' }).click();
  await expect(service(page).getByRole('button', { name: 'Run service' })).toBeVisible();
  await expect.poll(() => processesMentioning(mode)).toEqual([]);
  await expect.poll(() => previewVisible(app)).toBe(false);
  expect(
    await page.evaluate((id) => window.disnodo.workspaces.stop(id), workspace!.id),
  ).toMatchObject({ ok: true });

  await typeInTerminal(page, 'echo kept > notes.txt; sleep 30');
  await expect.poll(() => existsSync(join(worktree, 'notes.txt'))).toBe(true);
  await answerConfirmations(app, 0);
  await sidebarItem(page, 'Archive Fix login').click();
  await expect
    .poll(() => askedConfirmations(app))
    .toEqual(['Archive Fix login with sleep running?']);
  await expect(
    page.getByText('Archived. Its worktree, branch, files and conversations are kept'),
  ).toBeVisible();
  const archived = page.getByRole('status');
  await expect(archived).toContainText('Archived Fix login');
  await expect(archived).not.toContainText(/undo/i);
  expect(await page.evaluate(() => window.disnodo.terminal.list())).toEqual([]);
  expect((await workspaces(page))[0]?.archived).toBe(true);
  expect(await readFile(join(worktree, 'notes.txt'), 'utf8')).toBe('kept\n');
  expect(branches(repo.root)).toContain('fix-login');

  await archived.getByRole('button', { name: 'Restore task' }).click();
  await expect(page.getByRole('group', { name: 'Start an agent or a terminal' })).toBeVisible();
  expect(await environmentOf(page, 'Fix login')).toEqual({ phase: 'idle' });
  expect(processesMentioning(mode)).toEqual([]);
});

test('a recipe changed on disk runs only after it is approved again', async () => {
  const mode = `e2e-changed-${process.pid}`;
  repo = await createRepo({ app: true, recipe: { run: viteCommand({ mode }) } });
  launched = await launchApp();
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
  // The window may still show the approved recipe's Start; the main process must refuse it anyway.
  const refused = await page.evaluate((id) => window.disnodo.workspaces.start(id), workspace.id);
  expect(refused).toEqual({ ok: true, value: 'needs-approval' });
  await expect(service(page)).toContainText('Recipe needs review');
  await expect(service(page).getByRole('button', { name: 'Run service' })).toHaveCount(0);
  const ran = join(workspace.path, 'changed-recipe-ran');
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
  launched = await launchApp();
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
  const first = await launchApp({}, { keepUserData: true });
  launched = first;
  leftovers.push(first.userDataDir);
  const project = await addProject(first, repo.root);
  await approveRecipe(first.window, project);
  await createWorkspace(first.window, project, 'Survives');
  await createWorkspace(first.window, project, 'Deleted outside');
  await waitForPage(first.window, 'Survives');
  await waitForPage(first.window, 'Deleted outside');
  const before = await workspaces(first.window);
  await killApp(first);
  await first.close().catch(() => undefined);
  launched = undefined;
  await expect.poll(() => processesMentioning(mode), { timeout: 15_000 }).toEqual([]);

  const deleted = before.find((workspace) => workspace.name === 'Deleted outside')!;
  await rm(deleted.path, {
    recursive: true,
  });

  launched = await launchApp({}, { userDataDir: first.userDataDir });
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
  await page.getByRole('button', { name: 'Forget task' }).click();
  await expect(sidebarItem(page, 'Deleted outside')).toHaveCount(0);
  expect(branches(repo.root)).toContain(deleted.branch);
});

test('a package manager missing from the login shell’s PATH is named, with the fix', async () => {
  const bin = await mkdtemp(join(tmpdir(), 'disnodo-bin-'));
  leftovers.push(bin);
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
  launched = await launchApp({ SHELL: join(bin, 'login-shell') });
  const { app, window: page } = launched;
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] });
  }, repo.root);
  await page.getByRole('button', { name: 'Add project' }).click();
  await page.getByRole('option', { name: /^Local folder/ }).click();
  await expect(page.getByRole('dialog', { name: 'Add a project' })).toBeHidden();
  await expect(page.getByRole('combobox', { name: 'Project' })).toHaveText(basename(repo.root));

  await page.getByRole('textbox', { name: 'Task name' }).fill('Install');
  await page.getByRole('textbox', { name: 'Task name' }).press('Enter');
  await page.getByRole('group', { name: 'Start an agent or a terminal' }).waitFor();

  await service(page).getByRole('button', { name: 'Run service' }).click();
  const note = runSetup(page).getByRole('note', { name: 'pnpm not found' });
  await expect(note).toContainText('The project has pnpm-lock.yaml.');
  await expect(note).toContainText('Install pnpm.');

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
