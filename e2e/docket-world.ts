import { rm } from 'node:fs/promises';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { createAgentShim, statusAgentCommand } from './agent-shim';
import { launchApp, type LaunchedApp } from './launch';
import {
  listSessions,
  paletteChord,
  rowOf,
  startSession,
  tree,
  workspaceRows,
} from './sidebar-helpers';
import { killSessions, typeInTerminal, waitForTerminal } from './terminal-helpers';
import {
  addProject,
  approveRecipe,
  createRepo,
  createWorkspace,
  type FixtureRepo,
} from './workspace';
import type { TerminalSessionId } from '../src/shared/terminal';
import type { ProjectInfo, WorkspaceInfo } from '../src/shared/workspace';

// What the docket's specs share: a world of workspaces, and the ways to read the window.

export const mac = process.platform === 'darwin';
export const nextChord = mac ? 'Meta+j' : 'Control+Shift+j';
export const backChord = mac ? 'Meta+Shift+j' : 'Control+Shift+h';
export const newWorkspaceChord = mac ? 'Meta+n' : 'Control+Shift+n';
export const laterChord = mac ? 'Meta+l' : 'Control+Shift+l';

export const encode = (text: string) => Buffer.from(text).toString('base64');
export const result = 'state=done';
export const approval = (text: string) => `state=blocked:kind=permission:msg=${encode(text)}`;
export const asking = 'Run pnpm add stripe';

export type RepoOptions = Parameters<typeof createRepo>[0];

export interface Plan {
  readonly repos?: readonly RepoOptions[];
  /** Repositories whose recipe is approved before any workspace is made in them. */
  readonly approved?: readonly number[];
  /** Project index and name, in the order the workspaces are made. */
  readonly workspaces: readonly (readonly [project: number, name: string])[];
}

export interface World {
  readonly app: ElectronApplication;
  readonly page: Page;
  readonly projects: readonly ProjectInfo[];
  readonly repos: readonly FixtureRepo[];
  readonly made: ReadonlyMap<string, WorkspaceInfo>;
  /** The next run on the same state, after this one ended. */
  relaunch(): Promise<LaunchedApp>;
}

export async function withWorld(plan: Plan, body: (world: World) => Promise<void>): Promise<void> {
  const shim = await createAgentShim();
  const repos: FixtureRepo[] = [];
  const runs: LaunchedApp[] = [];
  let userDataDir: string | undefined;
  const launch = async (reuse?: string) => {
    const run = await launchApp(shim.env, {
      keepUserData: true,
      ...(reuse !== undefined && { userDataDir: reuse }),
    });
    runs.push(run);
    userDataDir = run.userDataDir;
    return run;
  };
  try {
    for (const options of plan.repos ?? [undefined]) repos.push(await createRepo(options));
    const first = await launch();
    const { app, window: page } = first;
    const projects: ProjectInfo[] = [];
    for (const [index, repo] of repos.entries()) {
      const project = await addProject(first, repo.root);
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
    const dir = first.userDataDir;
    await body({ app, page, projects, repos, made, relaunch: () => launch(dir) });
  } finally {
    try {
      for (const run of runs) {
        await killSessions(run.window);
        await run.close();
      }
    } finally {
      if (userDataDir) await rm(userDataDir, { recursive: true, force: true });
      await shim.remove();
      await Promise.all(repos.map((repo) => repo.remove()));
    }
  }
}

/**
 * A dialog tells the app it closed a few milliseconds after it is hidden, and that news would
 * close a palette opened again in the meantime. Wait for it before the next chord.
 */
export async function untilPaletteClosed(page: Page, close: () => Promise<void>): Promise<void> {
  const told = 'paletteToldClosed';
  await page.evaluate((name) => {
    const dialog = document.querySelector('dialog');
    Object.assign(window, {
      [name]: new Promise<void>((resolve) => {
        dialog?.addEventListener(
          'close',
          () => {
            resolve();
          },
          { once: true },
        );
      }),
    });
  }, told);
  await close();
  await page.evaluate((name) => (window as unknown as Record<string, Promise<void>>)[name], told);
}

/**
 * The palette's commands whose title starts with `title`, found by typing the whole title because
 * the palette matches letters in order. The palette is closed again before this returns.
 */
export async function offered(page: Page, title: string): Promise<string[]> {
  await page.keyboard.press(paletteChord);
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(palette.getByRole('combobox')).toBeFocused();
  await page.keyboard.type(title);
  const options = await palette.getByRole('option').allTextContents();
  await untilPaletteClosed(page, async () => {
    await page.keyboard.press('Escape');
    await expect(palette).toBeHidden();
  });
  return options.filter((option) => option.startsWith(title));
}

export const docketButton = (page: Page) => page.getByRole('button', { name: /^Next request/ });
export const backButton = (page: Page) => page.getByRole('button', { name: /^Back to / });
export const header = (page: Page) =>
  page.getByRole('region', { name: 'Terminal' }).locator('header');
export const visibleTerminal = (page: Page) => page.locator('[data-testid="terminal"]:visible');

export const levelOf = (page: Page, name: string) => rowOf(page, name).getAttribute('data-needs');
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

/** A report from the workspace's first session, waited for until its row shows the level. */
export async function report(
  world: World,
  name: string,
  line: string,
  level: 'blocked' | 'ready' | 'claim' | 'none',
): Promise<void> {
  const [session] = await sessionsIn(world, name);
  await say(world.page, session!.id, line);
  await expect(rowOf(world.page, name)).toHaveAttribute('data-needs', level);
}

/** Where the keyboard is, and whether that terminal is the one on screen. */
export const focusNow = (page: Page) =>
  page.evaluate(() => {
    const element = document.activeElement;
    const terminal = element?.closest('[data-testid="terminal"]');
    return {
      element: element?.tagName.toLowerCase() ?? 'none',
      inTerminal: Boolean(terminal),
      terminalVisible: terminal?.checkVisibility() ?? false,
    };
  });
export const keyboardInTerminal = { element: 'textarea', inTerminal: true, terminalVisible: true };

export const terminalBox = (page: Page) => visibleTerminal(page).boundingBox();
export const boxOf = (locator: Locator) => locator.boundingBox();

/** Starts a plain terminal in the workspace and has the status fixture claim to be blocked. */
export async function claim(world: World, name: string): Promise<void> {
  const { page } = world;
  await startSession(page, name, 'Terminal');
  await typeInTerminal(page, statusAgentCommand);
  await waitForTerminal(page, /status protocol \w+/);
  await typeInTerminal(page, 'state=blocked:kind=permission');
  await expect.poll(() => levelOf(page, name)).toBe('claim');
}
