import { rm } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { createAgentShim } from './agent-shim';
import { launchApp, type LaunchedApp } from './launch';
import { processesMentioning } from './preview-helpers';
import { quitApp } from './quit-helpers';
import { burst } from './keys';
import { listSessions, paletteChord, reading, rowOf, startSession, tree } from './sidebar-helpers';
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

const newTaskChord = process.platform === 'darwin' ? 'Meta+n' : 'Control+Shift+n';

/**
 * Starts the agent in the workspace, has it report once the developer has left for the
 * new-task form, since looking at a result clears it, and waits until its row says so.
 */
async function seed(page: Page, name: SeedName): Promise<void> {
  await startSession(page, name, 'Claude Code');
  for (const line of seeds[name].say) await typeInTerminal(page, `after 1000 ${line}`);
  await page.keyboard.press(newTaskChord);
  await expect.poll(() => reading(rowOf(page, name), name)).toBe(seeds[name].live);
}

/** The sidebar and the terminal pane; the run pane has glyphs of its own. */
const anywhere = (page: Page, glyph: string) =>
  page.locator(
    `nav svg[data-state="${glyph}"], section[aria-label="Terminal"] svg[data-state="${glyph}"]`,
  );

/**
 * Nothing reads as working or waiting, every seed keeps its record, and every seed is named as it
 * is kept. A SIGKILL can lose the window's last stored selection, so the next run may show a
 * result's own terminal, and a result on screen is seen: its row is checked by its record alone.
 */
async function expectKept(page: Page, names: readonly SeedName[], where: string): Promise<void> {
  for (const name of names) {
    const row = rowOf(page, name);
    // A result on screen reads as nothing, since looking at it cleared it.
    const read = async () => {
      const text = await reading(row, name);
      const shown = (await row.getAttribute('aria-current')) === 'true';
      return shown && text === '' && seeds[name].kept.startsWith('result')
        ? seeds[name].kept
        : text;
    };
    await expect.poll(read, { message: `${name}, ${where}` }).toBe(seeds[name].kept);
    const needs = await row.getAttribute('data-needs');
    expect(needs === 'ready' || (needs === 'none' && seeds[name].kept.startsWith('result'))).toBe(
      true,
    );
  }
  for (const glyph of ['active', 'paused', 'quiet', 'attention'])
    await expect(anywhere(page, glyph), `${glyph}, ${where}`).toHaveCount(0);
  await expect(page.locator('[data-needs="blocked"]'), where).toHaveCount(0);
  const sessions = await listSessions(page);
  expect(sessions.map(({ status }) => status.kind)).toEqual(sessions.map(() => 'past'));
  const results = names.filter((name) => seeds[name].kept.startsWith('result')).length;
  expect(
    sessions.filter(({ programs }) => programs.some(({ state }) => state === 'done')),
    where,
  ).toHaveLength(results);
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

/**
 * A note's Close deletes its record for good, so an Enter typed behind a slot key
 * or the palette must not reach it. Archiving a workspace removes its records.
 */
async function onlyAnArchiveRemovesRecords(page: Page): Promise<void> {
  const allKept = async (where: string) => {
    await expect(
      page.getByRole('region', { name: 'Terminal' }).getByRole('button', { name: 'Close' }),
      where,
    ).toBeVisible();
    await page.waitForTimeout(400);
    expect(await listSessions(page), where).toHaveLength(seedNames.length);
  };
  await burst(page, 2, 'Enter', 'Enter');
  await expect(rowOf(page, 'Result two')).toHaveAttribute('aria-current', 'true');
  await allKept('slot key, then Enter');

  await page.keyboard.press(paletteChord);
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(palette.getByRole('combobox')).toBeFocused();
  await page.keyboard.type('Workspace: Approval');
  await expect(palette.getByRole('option')).toHaveCount(1);
  await burst(page, 'Enter', 'Enter');
  await expect(rowOf(page, 'Approval')).toHaveAttribute('aria-current', 'true');
  await allKept('palette, then Enter');

  await tree(page).getByRole('button', { name: 'Archive Result two', exact: true }).click();
  await expect.poll(async () => (await listSessions(page)).length).toBe(seedNames.length - 1);
}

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
      if (how === 'quit') await onlyAnArchiveRemovesRecords(run.window);
      await run.close();
    });
  });
}
