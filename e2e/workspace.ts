import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import electronPath from 'electron';
import type { ProjectInfo, RecipeDraft, WorkspaceInfo } from '../src/shared/workspace';
import { createAgentShim, type AgentShim, type AgentShimOptions } from './agent-shim';
import { launchApp, type LaunchedApp, type LaunchOptions } from './launch';
import { openTerminal, waitForTerminal } from './ui';

export interface FixtureRepo {
  readonly root: string;
  remove(): Promise<void>;
}

interface RepoOptions {
  readonly app?: boolean;
  readonly recipe?: Partial<RecipeDraft>;
}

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

export function viteCommand({ mode = 'development', root = '.' } = {}): string {
  return [
    'ELECTRON_RUN_AS_NODE=1',
    quote(electronPath as unknown as string),
    quote(vite),
    quote(root),
    `--host 127.0.0.1 --port "$PORT" --strictPort --clearScreen false --mode ${mode}`,
  ].join(' ');
}

export function nodeCommand(source: string): string {
  return [
    'ELECTRON_RUN_AS_NODE=1',
    quote(electronPath as unknown as string),
    '-e',
    quote(source),
  ].join(' ');
}

export async function addProject(launched: LaunchedApp, folder: string): Promise<ProjectInfo> {
  await launched.app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] });
  }, folder);
  const result = await launched.window.evaluate(() => window.disnodo.workspaces.addProject());
  if (!result.ok || !result.value)
    throw new Error(`adding ${folder} failed: ${JSON.stringify(result)}`);
  return result.value;
}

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
  const result = await page.evaluate(
    ([id, value]) => window.disnodo.workspaces.create(id, { name: value }),
    [project.id, name] as const,
  );
  if (!result.ok) throw new Error(`creating ${name} failed: ${result.error}`);
  return result.value;
}

export interface LaunchedWorkspace extends LaunchedApp {
  readonly repo: FixtureRepo;
  readonly project: ProjectInfo;
  readonly workspace: WorkspaceInfo;
  readonly worktree: string;
  readonly shim: AgentShim;
}

interface WorkspaceLaunchOptions extends LaunchOptions {
  readonly repo?: RepoOptions;
  readonly approve?: boolean;
  readonly agents?: AgentShimOptions;
  readonly session?: 'Terminal' | 'Claude Code' | false;
}

export async function launchWorkspace(
  env: Record<string, string> = {},
  {
    repo: repoOptions,
    approve = false,
    agents,
    session = 'Terminal',
    ...launchOptions
  }: WorkspaceLaunchOptions = {},
): Promise<LaunchedWorkspace> {
  const shim = await createAgentShim(agents);
  const repo = await createRepo(repoOptions);
  const cleanUp = async () => {
    await repo.remove();
    await shim.remove();
  };
  let launched: LaunchedApp | undefined;
  try {
    launched = await launchApp({ ...shim.env, ...env }, launchOptions);
    let project = await addProject(launched, repo.root);
    if (approve) {
      await approveRecipe(launched.window, project);
      project = (await launched.window.evaluate(() => window.disnodo.workspaces.projects()))[0]!;
    }
    const workspace = await createWorkspace(launched.window, project, 'Fixture work');
    if (session) await openTerminal(launched.window, session);
    if (session === 'Claude Code')
      await waitForTerminal(launched.window, /status protocol supported/);
    const app = launched;
    return {
      ...app,
      repo,
      project,
      workspace,
      worktree: join(app.userDataDir, 'workspaces', project.name, workspace.branch),
      shim,
      async close() {
        try {
          await app.close();
        } finally {
          await cleanUp();
        }
      },
    };
  } catch (error) {
    await launched?.close().catch(() => undefined);
    await cleanUp();
    throw error;
  }
}

export async function choose(page: Page, name: string, option: string): Promise<void> {
  await page.getByRole('combobox', { name, exact: true }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
  await expect(page.getByRole('listbox')).toBeHidden();
}
