import { mkdir, rm } from 'node:fs/promises';
import { connect } from 'node:net';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { createAgentShim, statusAgentCommand } from './agent-shim';
import { capture, useColorScheme } from './capture';
import { measureContrast, type Measurement } from './contrast';
import { burst, slotChord } from './keys';
import { launchApp, type LaunchedApp } from './launch';
import { processesMentioning } from './preview-helpers';
import { quitApp } from './quit-helpers';
import {
  chooseLook,
  inAppearance,
  listSessions,
  painted,
  paletteChord,
  reading,
  rowOf,
  runFromPalette,
  startSession,
  tree,
} from './sidebar-helpers';
import { killSessions, terminalText, typeInTerminal, waitForTerminal } from './terminal-helpers';
import { addProject, approveRecipe, createRepo, createWorkspace, openTerminal } from './workspace';
import type { TerminalSessionInfo } from '../src/shared/terminal';
import type { ProjectInfo, WorkspaceInfo } from '../src/shared/workspace';

// What a session still owes the developer survives the app. Each test seeds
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
  readonly made: ReadonlyMap<string, WorkspaceInfo>;
  readonly project: ProjectInfo;
  /** The next run on the same state. */
  relaunch(): Promise<LaunchedApp>;
  /** The worktree folder Disnodo made for a workspace. */
  worktree(name: string): string;
}

/**
 * A first run with `names` as workspaces in one project. The body ends each
 * run itself; whatever is still open when it returns is closed here.
 */
async function withWorld(
  names: readonly string[],
  body: (world: World, first: LaunchedApp) => Promise<void>,
  repoOptions: Parameters<typeof createRepo>[0] = {},
): Promise<void> {
  const shim = await createAgentShim();
  const repo = await createRepo(repoOptions);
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
    const made = new Map<string, WorkspaceInfo>();
    for (const name of names) made.set(name, await createWorkspace(first.window, project, name));
    const dir = first.userDataDir;
    await body(
      {
        made,
        project,
        relaunch: () => launch(dir),
        worktree: (name) => join(dir, 'workspaces', project.name, made.get(name)!.branch),
      },
      first,
    );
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

const sessionsOf = async (page: Page, workspace: WorkspaceInfo): Promise<TerminalSessionInfo[]> =>
  (await listSessions(page)).filter(({ workspaceId }) => workspaceId === workspace.id);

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

const captureDir = process.env['DISNODO_CAPTURE_DIR'];

for (const how of ['quit', 'kill'] as const) {
  test(`after ${how === 'quit' ? 'quitting' : 'a SIGKILL'} with two results and two sessions waiting, nothing reads as working or waiting and each of the four is still named`, async () => {
    test.setTimeout(120_000);
    await withWorld(seedNames, async (world, first) => {
      for (const name of seedNames) await seed(first.window, name);
      await ended[how](first);

      const run = await world.relaunch();
      const { app, window: page } = run;
      await expectKept(page, seedNames, 'graphite');
      // A request that was open keeps no text: only finished records are stored.
      await expect(rowOf(page, 'Approval')).not.toContainText('stripe');

      await chooseLook(page, 'Timetable');
      await expect(page.locator('html')).toHaveAttribute('data-look', 'timetable');
      await expectKept(page, seedNames, 'timetable');

      if (how === 'quit' && captureDir) {
        await mkdir(captureDir, { recursive: true });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        let current = 'Timetable';
        for (const [look, suffix] of [
          ['Timetable', '-timetable'],
          ['Graphite', ''],
        ] as const) {
          if (look !== current) await chooseLook(page, look);
          current = look;
          for (const theme of ['light', 'dark'] as const) {
            await useColorScheme(app, page, theme);
            await inAppearance(page, theme);
            await rowOf(page, 'Approval').click();
            await page.mouse.move(700, 600);
            await painted(page);
            await capture(app, page, join(captureDir, `durable${suffix}-${theme}.png`));
          }
        }
        // The narrowest the sidebar goes.
        await useColorScheme(app, page, 'light');
        const handle = page.getByRole('separator').first();
        const box = await handle.boundingBox();
        if (!box) throw new Error('no separator');
        await page.mouse.move(box.x + box.width / 2, box.y + 300);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width / 2 - 60, box.y + 300, { steps: 8 });
        await page.mouse.up();
        await expect
          .poll(() => page.getByRole('complementary').evaluate((side) => side.clientWidth))
          .toBe(180);
        await page.mouse.move(700, 600);
        await painted(page);
        await capture(app, page, join(captureDir, 'durable-min-width.png'));
      }
      await run.close();
    });
  });
}

for (const how of ['quit', 'kill'] as const) {
  test(`after ${how === 'quit' ? 'quitting' : 'a SIGKILL'}, a session still has the name the user gave it`, async () => {
    test.setTimeout(90_000);
    await withWorld(['Result one'], async (world, first) => {
      const page = first.window;
      await seed(page, 'Result one');
      // Named after its last report, so nothing but the name is left to store.
      await runFromPalette(page, 'Rename terminal', /Rename terminal/);
      await page.keyboard.type('Reviewer');
      await page.keyboard.press('Enter');
      await expect
        .poll(async () => (await listSessions(page)).map(({ title }) => title))
        .toEqual(['Reviewer']);
      await ended[how](first);

      const run = await world.relaunch();
      await expectKept(run.window, ['Result one'], 'the named session');
      expect((await listSessions(run.window)).map(({ title }) => title)).toEqual(['Reviewer']);
      await rowOf(run.window, 'Result one').click();
      await expect(run.window.getByRole('heading', { name: 'Reviewer' })).toBeVisible();
      await run.close();
    });
  });
}

test('a plain shell, and an agent that reported done and then idle, leave nothing behind', async () => {
  test.setTimeout(90_000);
  await withWorld(['Plain', 'Idle', 'Result one'], async (world, first) => {
    const page = first.window;
    await startSession(page, 'Plain', 'Terminal');
    await typeInTerminal(page, 'echo hello');
    await waitForTerminal(page, /hello/);
    await startSession(page, 'Idle', 'Claude Code');
    await typeInTerminal(page, said('done', 'All finished'));
    await expect.poll(() => reading(rowOf(page, 'Idle'), 'Idle')).toBe('result All finished');
    await typeInTerminal(page, 'state=idle');
    await expect.poll(() => reading(rowOf(page, 'Idle'), 'Idle')).toBe('');
    await seed(page, 'Result one');
    await quitApp(first);

    const run = await world.relaunch();
    await expectKept(run.window, ['Result one'], 'only the result is left');
    for (const name of ['Plain', 'Idle']) {
      expect(await reading(rowOf(run.window, name), name), name).toBe('');
      await expect(rowOf(run.window, name)).toHaveAttribute('data-needs', 'none');
    }
    await run.close();
  });
});

test('closing a past session removes it for good, and the one that was not closed stays', async () => {
  test.setTimeout(120_000);
  const names = ['Result one', 'Result two'] as const;
  await withWorld(names, async (world, first) => {
    for (const name of names) await seed(first.window, name);
    await quitApp(first);

    const second = await world.relaunch();
    const page = second.window;
    await expectKept(page, names, 'second run');
    await rowOf(page, 'Result one').click();
    await page.getByRole('button', { name: 'Close Claude Code', exact: true }).click();
    await expect.poll(() => reading(rowOf(page, 'Result one'), 'Result one')).toBe('');
    await expect(rowOf(page, 'Result one')).toHaveAttribute('data-needs', 'none');
    expect(await reading(rowOf(page, 'Result two'), 'Result two')).toBe(seeds['Result two'].kept);
    await second.close();

    const third = await world.relaunch();
    await expect
      .poll(() => reading(rowOf(third.window, 'Result two'), 'Result two'))
      .toBe(seeds['Result two'].kept);
    expect(await reading(rowOf(third.window, 'Result one'), 'Result one')).toBe('');
    expect(await sessionsOf(third.window, world.made.get('Result one')!)).toEqual([]);
    expect(await sessionsOf(third.window, world.made.get('Result two')!)).toHaveLength(1);
    await third.close();
  });
});

test('archiving a workspace, and forgetting one whose folder was deleted, leave no past sessions behind', async () => {
  test.setTimeout(120_000);
  const names = ['Result one', 'Result two', 'Approval'] as const;
  await withWorld(names, async (world, first) => {
    for (const name of names) await seed(first.window, name);
    await quitApp(first);
    // Deleted outside Disnodo while it was closed.
    await rm(world.worktree('Approval'), { recursive: true });

    const second = await world.relaunch();
    const page = second.window;
    await expect(rowOf(page, 'Approval')).toContainText('missing');
    expect(await sessionsOf(page, world.made.get('Approval')!)).toHaveLength(1);
    // The note leaves the workspace's own way out in reach.
    await rowOf(page, 'Approval').click();
    const pane = page.getByRole('region', { name: 'Terminal' });
    await expect(pane.getByRole('list', { name: 'Left by Claude Code' })).toBeVisible();
    await expect(pane).toContainText('Its folder is gone');
    await pane.getByRole('button', { name: 'Forget workspace', exact: true }).click();
    await expect(rowOf(page, 'Approval')).toHaveCount(0);
    await expect
      .poll(async () => (await listSessions(page)).map(({ workspaceId }) => workspaceId))
      .not.toContain(world.made.get('Approval')!.id);

    await tree(page).getByRole('button', { name: 'Archive Result two', exact: true }).click();
    await expect
      .poll(async () => (await sessionsOf(page, world.made.get('Result two')!)).length)
      .toBe(0);
    expect(await sessionsOf(page, world.made.get('Result one')!)).toHaveLength(1);
    await second.close();

    const third = await world.relaunch();
    await expect
      .poll(() => reading(rowOf(third.window, 'Result one'), 'Result one'))
      .toBe(seeds['Result one'].kept);
    const left = await listSessions(third.window);
    expect(left.map(({ workspaceId }) => workspaceId)).toEqual([world.made.get('Result one')!.id]);
    await third.close();
  });
});

const longError =
  'Lint failed in 3 files after the billing module was rebased onto main and every invoice total helper was renamed';

test('a past session shows a note, never a terminal, and the note closes it or starts a session', async () => {
  test.setTimeout(120_000);
  await withWorld(['Notes'], async (world, first) => {
    const page = first.window;
    await startSession(page, 'Notes', 'Claude Code');
    await typeInTerminal(page, said('done', 'Updated the changelog'));
    await typeInTerminal(page, said('error', longError, ':id=lint'));
    await typeInTerminal(page, said('working', undefined, ':id=turn'));
    await expect.poll(async () => (await listSessions(page))[0]?.programs.length).toBe(3);
    await expect.poll(() => reading(rowOf(page, 'Notes'), 'Notes')).toContain('error Lint failed');
    await quitApp(first);

    const run = await world.relaunch();
    const { window: relaunched } = run;
    const pane = relaunched.getByRole('region', { name: 'Terminal' });
    const note = pane.getByRole('list', { name: 'Left by Claude Code' });
    await expect(pane.getByRole('heading', { level: 1, name: 'Claude Code' })).toBeVisible();
    await expect(pane).toContainText('From an earlier run of Disnodo');
    await expect(pane).toContainText('its screen was not kept');
    await expect(pane).toContainText('stays here until you close it');
    await expect(relaunched.locator('[data-testid="terminal"]')).toHaveCount(0);
    expect(await listSessions(relaunched)).toHaveLength(1);

    const items = note.getByRole('listitem');
    await expect(items).toHaveCount(3);
    await expect(items.nth(0)).toHaveText('stopped was mid-turn when Disnodo ended');
    await expect(items.nth(1)).toHaveText(`error ${longError}`);
    await expect(items.nth(2)).toHaveText('result Updated the changelog');
    // The note wraps a long fact in full.
    const wrapped = await items.nth(1).evaluate((item) => ({
      clipped: item.scrollWidth > item.clientWidth,
      height: item.getBoundingClientRect().height,
      line: parseFloat(getComputedStyle(item).lineHeight),
    }));
    expect(wrapped.clipped).toBe(false);
    expect(wrapped.height).toBeGreaterThan(wrapped.line * 1.5);
    // The heading has the focus, with no ring: a typed key closes nothing, and one Tab reaches Close.
    expect(
      await relaunched.evaluate(() => {
        const focused = document.activeElement;
        return focused && [focused.tagName, getComputedStyle(focused).outlineStyle];
      }),
    ).toEqual(['H1', 'none']);
    await relaunched.keyboard.press('Tab');
    await expect(pane.getByRole('button', { name: 'Close', exact: true })).toBeFocused();

    await expect(
      pane.getByRole('group', { name: 'Start a new session in this workspace', exact: true }),
    ).toBeVisible();
    await openTerminal(relaunched, 'Terminal');
    await waitForTerminal(relaunched, /\$/);
    await typeInTerminal(relaunched, 'echo started-from-the-note');
    await waitForTerminal(relaunched, /started-from-the-note\s*started-from-the-note/);
    expect(await listSessions(relaunched)).toHaveLength(2);

    await relaunched
      .getByRole('list', { name: 'Notes sessions' })
      .getByRole('listitem')
      .first()
      .getByRole('button')
      .first()
      .click();
    await expect(relaunched.locator('[data-testid="terminal"]:visible')).toHaveCount(0);
    await pane.getByRole('button', { name: 'Close', exact: true }).click();
    await expect.poll(async () => (await listSessions(relaunched)).length).toBe(1);
    await expect(pane.getByRole('list', { name: 'Left by Claude Code' })).toHaveCount(0);
    expect((await listSessions(relaunched))[0]?.status.kind).toBe('running');
    await killSessions(relaunched);
    await run.close();
  });
});

test('keys typed after closing one past session close none of the others', async () => {
  test.setTimeout(120_000);
  await withWorld(['Many'], async (world, first) => {
    const page = first.window;
    await startSession(page, 'Many', 'Claude Code');
    await typeInTerminal(page, said('done', 'Rebased onto main'));
    for (let extra = 0; extra < 2; extra++) {
      await page.getByRole('button', { name: /^New terminal/ }).click();
      // The new terminal's prompt, not the screen of the one before it.
      await expect.poll(() => terminalText(page)).toMatch(/^(?![^]*status protocol)[^]*\$/);
      await typeInTerminal(page, statusAgentCommand);
      await waitForTerminal(page, /status protocol \w+/);
      await typeInTerminal(page, 'state=done');
    }
    await expect
      .poll(async () => (await listSessions(page)).map(({ programs }) => programs.length))
      .toEqual([1, 1, 1]);
    await quitApp(first);

    const run = await world.relaunch();
    const relaunched = run.window;
    const many = world.made.get('Many')!;
    await expect.poll(async () => (await sessionsOf(relaunched, many)).length).toBe(3);
    await rowOf(relaunched, 'Many').click();
    await relaunched
      .getByRole('region', { name: 'Terminal' })
      .getByRole('button', { name: 'Close', exact: true })
      .click();
    await expect.poll(async () => (await sessionsOf(relaunched, many)).length).toBe(2);
    // The next note is on screen before a key is typed, so no key lands on the Close that is leaving.
    await expect(
      relaunched.getByRole('list', { name: 'Many sessions' }).getByRole('listitem'),
    ).toHaveCount(2);

    // Typed as into a terminal. A Close that kept focus would take the space and the Enter.
    await relaunched.keyboard.type('git status');
    await relaunched.keyboard.press('Enter');
    await relaunched.keyboard.press('Space');
    await relaunched.waitForTimeout(400);
    expect(await sessionsOf(relaunched, many)).toHaveLength(2);
    expect(await relaunched.evaluate(() => document.activeElement?.tagName)).toBe('H1');
    await run.close();
  });
});

test('a note taller than its pane scrolls to its Close', async () => {
  test.setTimeout(120_000);
  await withWorld(['Tall'], async (world, first) => {
    const page = first.window;
    await startSession(page, 'Tall', 'Claude Code');
    const long = 'Lint failed in the billing module. '.repeat(40);
    await typeInTerminal(page, said('error', long, ':id=lint'));
    await typeInTerminal(page, said('error', long, ':id=types'));
    await expect.poll(async () => (await listSessions(page))[0]?.programs.length).toBe(2);
    await quitApp(first);

    const run = await world.relaunch();
    const pane = run.window.getByRole('region', { name: 'Terminal' });
    const close = pane.getByRole('button', { name: 'Close', exact: true });
    await expect(pane.getByRole('list', { name: 'Left by Claude Code' })).toBeVisible();
    await expect(close).not.toBeInViewport();
    await pane.hover();
    await run.window.mouse.wheel(0, 10_000);
    await expect(close).toBeInViewport();
    await run.close();
  });
});

const portOpen = (port: number) =>
  new Promise<boolean>((resolve) => {
    const socket = connect({ port, host: '127.0.0.1' });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => {
      resolve(false);
    });
  });

test('an archive that is refused keeps what earlier runs left', async () => {
  test.setTimeout(120_000);
  // A listener in a session of its own outlives the service and keeps its port.
  const holder = `e2e-holder-${process.pid}`;
  const listener = "require('net').createServer().listen(Number(process.env.PORT))";
  const run = `setsid '${process.execPath}' -e "${listener}" ${holder} </dev/null >/dev/null 2>&1 & sleep 30`;
  await withWorld(
    ['Result one'],
    async (world, first) => {
      await seed(first.window, 'Result one');
      await quitApp(first);

      const second = await world.relaunch();
      const page = second.window;
      const workspace = world.made.get('Result one')!;
      await expectKept(page, ['Result one'], 'before the archive');
      try {
        await approveRecipe(page, world.project);
        const started = await page.evaluate(
          (id) => window.disnodo.workspaces.start(id),
          workspace.id,
        );
        expect(started).toMatchObject({ ok: true });
        await expect.poll(() => portOpen(workspace.ports[0]!)).toBe(true);
        await tree(page).getByRole('button', { name: 'Archive Result one', exact: true }).click();
        await expect(page.getByRole('alert').filter({ hasText: 'still hold port' })).toBeVisible();
        expect(await sessionsOf(page, workspace)).toHaveLength(1);
      } finally {
        for (const pid of processesMentioning(holder)) process.kill(pid, 'SIGKILL');
      }
      await second.close();

      const third = await world.relaunch();
      await expect.poll(async () => (await sessionsOf(third.window, workspace)).length).toBe(1);
      await third.close();
    },
    { recipe: { run } },
  );
});

test('a slot key or the palette, with Enter right behind, never closes the record it arrives at', async () => {
  test.setTimeout(120_000);
  await withWorld(['Past', 'Live'], async (world, first) => {
    const page = first.window;
    await startSession(page, 'Past', 'Claude Code');
    await typeInTerminal(page, said('done', 'Rebased onto main'));
    await expect.poll(() => reading(rowOf(page, 'Past'), 'Past')).toBe('result Rebased onto main');
    await quitApp(first);

    const run = await world.relaunch();
    const relaunched = run.window;
    const past = world.made.get('Past')!;
    const stillThere = async (where: string) => {
      await relaunched.waitForTimeout(400);
      expect(await sessionsOf(relaunched, past), where).toHaveLength(1);
      await expect(
        relaunched.getByRole('region', { name: 'Terminal' }).getByRole('button', {
          name: 'Close',
          exact: true,
        }),
        where,
      ).toBeVisible();
    };

    await rowOf(relaunched, 'Live').click();
    await openTerminal(relaunched, 'Terminal');
    await waitForTerminal(relaunched, /\$/);
    await burst(relaunched, 1, 'Enter');
    await expect(rowOf(relaunched, 'Past')).toHaveAttribute('aria-current', 'true');
    await stillThere('slot key');

    await rowOf(relaunched, 'Live').click();
    await waitForTerminal(relaunched, /\$/);
    await burst(relaunched, 1, 'Enter', 'Enter');
    await stillThere('slot key and two Enters');

    await rowOf(relaunched, 'Live').click();
    await waitForTerminal(relaunched, /\$/);
    await relaunched.keyboard.press(paletteChord);
    const palette = relaunched.getByRole('dialog', { name: 'Command palette' });
    await expect(palette.getByRole('combobox')).toBeFocused();
    await relaunched.keyboard.type('Workspace: Past');
    await expect(palette.getByRole('option')).toHaveCount(1);
    await burst(relaunched, 'Enter', 'Enter');
    await expect(rowOf(relaunched, 'Past')).toHaveAttribute('aria-current', 'true');
    await stillThere('palette');

    await rowOf(relaunched, 'Live').click();
    await relaunched.keyboard.press(slotChord(1));
    await relaunched.keyboard.press('Enter');
    await stillThere('slot key, then Enter');
    await killSessions(relaunched);
    await run.close();
  });
});

const below = (measurement: Measurement) => measurement.ratio < measurement.need;

test('the note’s words and facts keep their contrast in both looks and appearances', async () => {
  test.setTimeout(120_000);
  await withWorld(['Agent', 'Claimed'], async (world, first) => {
    const page = first.window;
    await startSession(page, 'Agent', 'Claude Code');
    await typeInTerminal(page, said('done', longError, ':id=turn'));
    await typeInTerminal(page, said('error', 'Lint failed', ':id=lint'));
    await typeInTerminal(page, said('blocked', undefined, ':id=ask:kind=permission'));
    await expect.poll(async () => (await listSessions(page))[0]?.programs.length).toBe(3);

    await startSession(page, 'Claimed', 'Terminal');
    await typeInTerminal(page, statusAgentCommand);
    await waitForTerminal(page, /status protocol \w+/);
    await typeInTerminal(page, 'state=done');
    await expect.poll(() => reading(rowOf(page, 'Claimed'), 'Claimed')).toContain('claim');
    await quitApp(first);

    const run = await world.relaunch();
    const { app, window: relaunched } = run;
    await relaunched.emulateMedia({ reducedMotion: 'reduce' });
    for (const look of ['Graphite', 'Timetable'] as const) {
      if (look === 'Timetable') await chooseLook(relaunched, look);
      for (const theme of ['light', 'dark'] as const) {
        await useColorScheme(app, relaunched, theme);
        await inAppearance(relaunched, theme);
        for (const [name, words] of [
          ['Agent', ['stopped', 'error', 'result']],
          ['Claimed', ['claim']],
        ] as const) {
          await rowOf(relaunched, name).click();
          await relaunched.mouse.move(700, 600);
          await painted(relaunched);
          const where = `${look}, ${theme}, ${name}`;
          await expect(relaunched.locator('[data-testid="terminal"]')).toHaveCount(0);
          const measured = await measureContrast(relaunched);
          expect(measured.filter(below), where).toEqual([]);
          const note = measured.filter(({ what }) => /needWord|needFact/.test(what));
          const noted = note.map(({ sample }) => sample);
          for (const word of words) expect(noted, where).toContain(word);
          expect(
            note.filter(({ what }) => what.includes('needFact')).length,
            where,
          ).toBeGreaterThanOrEqual(words.length);
        }
      }
    }
    await run.close();
  });
});
