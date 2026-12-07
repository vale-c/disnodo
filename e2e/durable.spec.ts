import { rm } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { createAgentShim } from './agent-shim';
import { launchApp, type LaunchedApp } from './launch';
import { processesMentioning } from './preview-helpers';
import { quitApp } from './quit-helpers';
import { listSessions, reading, rowOf, startSession } from './sidebar-helpers';
import { killSessions, typeInTerminal } from './terminal-helpers';
import { addProject, createRepo, createWorkspace } from './workspace';

// What a session still owes the developer survives the app. The test seeds
// sessions with the status fixture, ends the app, and reads the window of the
// next run on the same user-data folder.

const encode = (text: string) => Buffer.from(text).toString('base64');
const said = (state: string, text?: string, extra = '') =>
  `state=${state}${extra}${text === undefined ? '' : `:msg=${encode(text)}`}`;

/** What a session reports, and how its workspace's row reads while it is live and after a relaunch. */
interface Seed {
  readonly say: readonly string[];
  readonly live: string;
  readonly kept: string;
}

const waiting = 'stopped was waiting when Disnodo ended';
const seeds = {
  'Result one': {
    say: [said('done', 'Rebased onto main')],
    live: 'result Rebased onto main',
    kept: 'result Rebased onto main',
  },
  'Result two': {
    say: [said('done', 'Updated the changelog')],
    live: 'result Updated the changelog',
    kept: 'result Updated the changelog',
  },
  Approval: {
    say: [said('blocked', 'Run pnpm add stripe', ':kind=permission')],
    live: 'approve Run pnpm add stripe',
    kept: waiting,
  },
  Question: {
    say: [said('blocked', 'Round half-even or half-up?', ':kind=question')],
    live: 'answer Round half-even or half-up?',
    kept: waiting,
  },
} as const satisfies Record<string, Seed>;
type SeedName = keyof typeof seeds;
const seedNames = Object.keys(seeds) as SeedName[];

interface World {
  /** The next run on the same state. */
  relaunch(): Promise<LaunchedApp>;
}

/**
 * A first run with `names` as workspaces in one project. The body ends each
 * run itself; whatever is still open when it returns is closed here.
 */
async function withWorld(
  names: readonly string[],
  body: (world: World, first: LaunchedApp) => Promise<void>,
): Promise<void> {
  const shim = await createAgentShim();
  const repo = await createRepo();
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
    const first = await launch();
    const project = await addProject(first, repo.root);
    for (const name of names) await createWorkspace(first.window, project, name);
    const dir = first.userDataDir;
    await body({ relaunch: () => launch(dir) }, first);
  } finally {
    try {
      for (const run of runs) {
        await killSessions(run.window);
        // close() fails on a SIGKILL, which is how that run was meant to end.
        if (killed.has(run)) await run.close().catch(() => undefined);
        else await run.close();
      }
    } finally {
      if (userDataDir) await rm(userDataDir, { recursive: true, force: true });
      await shim.remove();
      await repo.remove();
    }
  }
}

/** Starts the agent in the workspace, has it report, and waits until its row says so. */
async function seed(page: Page, name: SeedName): Promise<void> {
  await startSession(page, name, 'Claude Code');
  for (const line of seeds[name].say) await typeInTerminal(page, line);
  await expect.poll(() => reading(rowOf(page, name), name)).toBe(seeds[name].live);
}

/** The sidebar and the terminal pane; the run pane has glyphs of its own. */
const anywhere = (page: Page, glyph: string) =>
  page.locator(
    `nav svg[data-state="${glyph}"], section[aria-label="Terminal"] svg[data-state="${glyph}"]`,
  );

/** Nothing reads as working or waiting, and every seed is named as it is kept. */
async function expectKept(page: Page, names: readonly SeedName[], where: string): Promise<void> {
  for (const name of names) {
    await expect
      .poll(() => reading(rowOf(page, name), name), { message: `${name}, ${where}` })
      .toBe(seeds[name].kept);
    await expect(rowOf(page, name), `${name}, ${where}`).toHaveAttribute('data-needs', 'ready');
  }
  for (const glyph of ['active', 'paused', 'quiet', 'attention'])
    await expect(anywhere(page, glyph), `${glyph}, ${where}`).toHaveCount(0);
  await expect(page.locator('[data-head], [data-needs="blocked"]'), where).toHaveCount(0);
  const sessions = await listSessions(page);
  expect(sessions.map(({ status }) => status.kind)).toEqual(sessions.map(() => 'past'));
  expect(sessions, where).toHaveLength(names.length);
}

const killed = new Set<LaunchedApp>();
const ended = {
  quit: async (run: LaunchedApp) => {
    await quitApp(run);
  },
  kill: async (run: LaunchedApp) => {
    killed.add(run);
    process.kill(run.app.process().pid!, 'SIGKILL');
    await run.close().catch(() => undefined);
    // The agents are hung up when their terminals go; none may outlive the run.
    await expect.poll(() => processesMentioning('status-agent.mjs')).toEqual([]);
  },
} as const;

for (const how of ['quit', 'kill'] as const) {
  test(`after ${how === 'quit' ? 'quitting' : 'a SIGKILL'} with two results and two sessions waiting, nothing reads as working or waiting and each of the four is still named`, async () => {
    test.setTimeout(120_000);
    await withWorld(seedNames, async (world, first) => {
      for (const name of seedNames) await seed(first.window, name);
      await ended[how](first);

      const run = await world.relaunch();
      await expectKept(run.window, seedNames, 'after the relaunch');
      // A request that was open keeps no text: only finished records are stored.
      await expect(rowOf(run.window, 'Approval')).not.toContainText('stripe');
      await run.close();
    });
  });
}
