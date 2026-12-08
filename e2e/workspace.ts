import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import electronPath from 'electron';
import type { ProjectInfo, RecipeDraft, WorkspaceInfo } from '../src/shared/workspace';
import { launchApp, type LaunchedApp, type LaunchOptions } from './launch';

export interface FixtureRepo {
  readonly root: string;
  remove(): Promise<void>;
}

interface RepoOptions {
  /** Commits the preview fixture app instead of a README. */
  readonly app?: boolean;
  /** Writes `.disnodo/environment.json`, untracked, in the main checkout. */
  readonly recipe?: Partial<RecipeDraft>;
}

/** A Git repository with one commit on `main`, in a temporary folder. */
export async function createRepo(options: RepoOptions = {}): Promise<FixtureRepo> {
  const root = await mkdtemp(join(tmpdir(), 'disnodo-repo-'));
  if (options.app) {
    await cp(join(process.cwd(), 'fixtures/preview-app'), root, { recursive: true });
  } else {
    await writeFile(join(root, 'README.md'), '# Fixture\n');
  }
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=Disnodo', '-c', 'user.email=e2e@disnodo.invalid', ...args],
      {
        cwd: root,
        stdio: 'ignore',
      },
    );
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-q', '-m', 'Initial commit');
  if (options.recipe) {
    await mkdir(join(root, '.disnodo'));
    await writeFile(join(root, '.disnodo/environment.json'), JSON.stringify(options.recipe));
  }
  return { root, remove: () => rm(root, { recursive: true, force: true }) };
}

const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;
// Vite's exports map hides its CLI entry, so locate it through the package manifest.
const vite = join(
  dirname(createRequire(import.meta.url).resolve('vite/package.json')),
  'bin/vite.js',
);

/**
 * Serves the workspace with Vite on Electron's own Node, on the workspace's
 * PORT. `mode` marks the command line, so a test can find the server's processes.
 */
export function viteCommand({ mode = 'development', root = '.' } = {}): string {
  return [
    'ELECTRON_RUN_AS_NODE=1',
    quote(electronPath as unknown as string),
    quote(vite),
    quote(root),
    `--host 127.0.0.1 --port "$PORT" --strictPort --clearScreen false --mode ${mode}`,
  ].join(' ');
}

/** Runs `source` with `node -e` on Electron's own Node. */
export function nodeCommand(source: string): string {
  return [
    'ELECTRON_RUN_AS_NODE=1',
    quote(electronPath as unknown as string),
    '-e',
    quote(source),
  ].join(' ');
}

/** Adds `folder` as a project the way the user does, answering the folder dialog. */
export async function addProject(launched: LaunchedApp, folder: string): Promise<ProjectInfo> {
  await launched.app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] });
  }, folder);
  const result = await launched.window.evaluate(() => window.disnodo.workspaces.addProject());
  if (!result.ok || !result.value)
    throw new Error(`adding ${folder} failed: ${JSON.stringify(result)}`);
  return result.value;
}

/** Approves the project's recipe as it is on disk. */
export async function approveRecipe(page: Page, project: ProjectInfo): Promise<void> {
  if (project.recipe.kind !== 'unapproved')
    throw new Error(`no recipe to approve: ${project.recipe.kind}`);
  const result = await page.evaluate(
    ([id, fingerprint]) => window.disnodo.workspaces.approveRecipe(id, fingerprint),
    [project.id, project.recipe.fingerprint] as const,
  );
  expect(result).toEqual({ ok: true, value: undefined });
}

export async function createWorkspace(
  page: Page,
  project: ProjectInfo,
  name: string,
): Promise<WorkspaceInfo> {
  const result = await page.evaluate(([id, value]) => window.disnodo.workspaces.create(id, value), [
    project.id,
    name,
  ] as const);
  if (!result.ok) throw new Error(`creating ${name} failed: ${result.error}`);
  return result.value;
}

/** Opens a session from the workspace's start view and waits for its terminal. */
export async function openTerminal(page: Page, choice = 'Terminal'): Promise<void> {
  await page
    .getByRole('group', { name: /^Start a (new )?session/ })
    .getByRole('button', { name: new RegExp(`^${choice}`) })
    .click();
  await page.locator('[data-testid="terminal"]:visible textarea').waitFor();
}

export interface LaunchedWorkspace extends LaunchedApp {
  readonly repo: FixtureRepo;
  readonly project: ProjectInfo;
  readonly workspace: WorkspaceInfo;
  /** The workspace's worktree. */
  readonly worktree: string;
}

interface WorkspaceLaunchOptions extends LaunchOptions {
  readonly repo?: RepoOptions;
  /** Approves the recipe before the workspace is created, so creating it starts the service. */
  readonly approve?: boolean;
  /** Opens a plain terminal in the workspace (default). */
  readonly terminal?: boolean;
}

/** Launches the app with one project and one workspace selected, by default with a terminal open in it. */
export async function launchWorkspace(
  env: Record<string, string> = {},
  {
    repo: repoOptions,
    approve = false,
    terminal = true,
    ...launchOptions
  }: WorkspaceLaunchOptions = {},
): Promise<LaunchedWorkspace> {
  const repo = await createRepo(repoOptions);
  const launched = await launchApp(env, launchOptions);
  try {
    let project = await addProject(launched, repo.root);
    if (approve) {
      await approveRecipe(launched.window, project);
      project = (await launched.window.evaluate(() => window.disnodo.workspaces.projects()))[0]!;
    }
    const workspace = await createWorkspace(launched.window, project, 'Fixture work');
    if (terminal) await openTerminal(launched.window);
    return {
      ...launched,
      repo,
      project,
      workspace,
      worktree: join(launched.userDataDir, 'workspaces', project.name, workspace.branch),
      async close() {
        try {
          await launched.close();
        } finally {
          await repo.remove();
        }
      },
    };
  } catch (error) {
    await launched.close().catch(() => undefined);
    await repo.remove();
    throw error;
  }
}

/** Picks `option` in the list named `name`, by pointer, as a person does. */
export async function choose(page: Page, name: string, option: string): Promise<void> {
  await page.getByRole('combobox', { name, exact: true }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
  await expect(page.getByRole('listbox')).toBeHidden();
}
