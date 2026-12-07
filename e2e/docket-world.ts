import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { createAgentShim } from './agent-shim';
import { launchApp, type LaunchedApp } from './launch';
import { listSessions, tree, workspaceRows } from './sidebar-helpers';
import { killSessions } from './terminal-helpers';
import {
  addProject,
  approveRecipe,
  createRepo,
  createWorkspace,
  type FixtureRepo,
} from './workspace';
import type { TerminalSessionId } from '../src/shared/terminal';
import type { ProjectInfo, WorkspaceInfo } from '../src/shared/workspace';

export const mac = process.platform === 'darwin';
export const newWorkspaceChord = mac ? 'Meta+n' : 'Control+Shift+n';

export const asking = 'Run pnpm add stripe';

export interface Plan {
  readonly repos?: readonly Parameters<typeof createRepo>[0][];
  /** Repositories whose recipe is approved before any workspace is made in them. */
  readonly approved?: readonly number[];
  readonly workspaces: readonly (readonly [project: number, name: string])[];
}

export interface World {
  readonly app: ElectronApplication;
  readonly page: Page;
  readonly projects: readonly ProjectInfo[];
  readonly repos: readonly FixtureRepo[];
  readonly made: ReadonlyMap<string, WorkspaceInfo>;
}

/** One run with the planned projects and workspaces, where `claude` is the status fixture. */
export async function withWorld(plan: Plan, body: (world: World) => Promise<void>): Promise<void> {
  const shim = await createAgentShim();
  const repos: FixtureRepo[] = [];
  let launched: LaunchedApp | undefined;
  try {
    for (const options of plan.repos ?? [undefined]) repos.push(await createRepo(options));
    launched = await launchApp(shim.env);
    const { app, window: page } = launched;
    const projects: ProjectInfo[] = [];
    for (const [index, repo] of repos.entries()) {
      const project = await addProject(launched, repo.root);
      if (plan.approved?.includes(index)) await approveRecipe(page, project);
      projects.push(project);
    }
    const made = new Map<string, WorkspaceInfo>();
    for (const [index, name] of plan.workspaces) {
      const project = projects[index];
      if (!project) throw new Error(`no project ${index}`);
      made.set(name, await createWorkspace(page, project, name));
    }
    // Creating a workspace runs its setup first, so a row is usable only a moment later.
    await expect(tree(page).locator('button[data-needs]')).toHaveCount(plan.workspaces.length);
    await body({ app, page, projects, repos, made });
  } finally {
    try {
      await killSessions(launched?.window);
      await launched?.close();
    } finally {
      await shim.remove();
      await Promise.all(repos.map((repo) => repo.remove()));
    }
  }
}

/** The workspace the window shows, by name; read at once, so a poll never waits on a row that is not there. */
export const landed = (page: Page) =>
  page.evaluate(
    (rows) =>
      document.querySelector(`nav ${rows}[aria-current]`)?.querySelector('[data-voice="name"]')
        ?.textContent ?? null,
    workspaceRows,
  );

export const say = (page: Page, session: TerminalSessionId, line: string) =>
  page.evaluate(
    ([id, text]) => {
      window.disnodo.terminal.input(id, `${text}\r`);
    },
    [session, line] as const,
  );

export async function sessionsIn({ page, made }: World, name: string) {
  const id = made.get(name)?.id;
  const found = (await listSessions(page)).filter(({ workspaceId }) => workspaceId === id);
  if (found.length === 0) throw new Error(`no session in ${name}`);
  return found;
}
