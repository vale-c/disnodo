import { mkdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { createAgentShim, statusAgentCommand } from './agent-shim';
import { capture, useColorScheme } from './capture';
import { measureContrast, type Measurement } from './contrast';
import { typeInTerminal, waitForTerminal } from './terminal-helpers';
import {
  addProject,
  approveRecipe,
  createRepo,
  createWorkspace,
  launchWorkspace,
  openTerminal,
  type LaunchedWorkspace,
} from './workspace';
import { launchApp, type LaunchedApp } from './launch';
import type { TerminalSessionInfo } from '../src/shared/terminal';
import type { WorkspaceInfo } from '../src/shared/workspace';

// M2's gate, in the real window: eight fixture workspaces, each in one of the
// states the sidebar must tell apart, read on rows that are not selected. The
// agents are the status fixture behind a `claude` shim, started from the start
// view, so their reports are the ones Disnodo can vouch for.

const encode = (text: string) => Buffer.from(text).toString('base64');
const approval = 'Run pnpm add stripe';
const question = 'Round half-even or half-up?';
const rateLimit = 'Rate limited';

const tree = (page: Page) => page.getByRole('navigation', { name: 'Workspaces' });
/** A workspace's row button, whatever its state: the first thing in its list item. A session's sits in the item itself. */
const workspaceRows = 'li > div > button:first-child';
/** A workspace's row, found by the name it prints. */
const rowOf = (page: Page, name: string): Locator =>
  tree(page)
    .locator(workspaceRows)
    .filter({ has: page.getByText(name, { exact: true }) });

/** What the row prints besides the workspace's name: the need and its fact, the other needs and the service. */
async function reading(row: Locator, name: string): Promise<string> {
  const text = await row.evaluate((button) => button.textContent);
  expect(text.startsWith(name)).toBe(true);
  return text.slice(name.length);
}

const listSessions = (page: Page): Promise<TerminalSessionInfo[]> =>
  page.evaluate(() => window.disnodo.terminal.list());

/** Every workspace row's box, by the folder its title names. */
const rowBoxes = (page: Page) =>
  page.evaluate(
    (rows) =>
      Object.fromEntries(
        [...document.querySelectorAll(`nav ${rows}`)].map((button) => {
          const { x, y, width, height } = button.getBoundingClientRect();
          return [button.getAttribute('title') ?? '', { x, y, width, height }];
        }),
      ),
    workspaceRows,
  );

/** Waits until the window follows the appearance. */
const inAppearance = async (page: Page, theme: 'light' | 'dark') => {
  await page.waitForFunction(
    (dark) => matchMedia('(prefers-color-scheme: dark)').matches === dark,
    theme === 'dark',
  );
  await painted(page);
};

/** Waits until what changed has been drawn. */
const painted = (page: Page) =>
  page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );

/**
 * Pairs below their minimum that a design decision, not a token or a few
 * lines of CSS, has to settle. Each names the measured ratio. Empty means the
 * window meets 4.5:1 for text and 3:1 for glyphs wherever the test looks.
 */
const knownBelow: readonly {
  readonly what: string;
  readonly sample: string;
  readonly ratio: number;
}[] = [];

const isBelow = (measurement: Measurement) =>
  measurement.ratio < measurement.need &&
  !knownBelow.some(
    ({ what, sample }) => what === measurement.what && sample === measurement.sample,
  );

/** The two states the contrast is measured in: a workspace's own row selected, and a session's. */
const views = [
  { selected: 'Server down', hovered: 'Billing approval' },
  { selected: 'Typed by hand', hovered: 'Typed by hand' },
] as const;

/** Selects the workspace and starts a session from its start view. */
async function startSession(page: Page, name: string, choice: 'Claude Code' | 'Terminal') {
  await rowOf(page, name).click();
  await openTerminal(page, choice);
  await waitForTerminal(page, choice === 'Terminal' ? /\$/ : /status protocol supported/);
}

test('eight workspaces in seven states read differently, a forged report is a claim, and no row moves or changes size', async () => {
  const shim = await createAgentShim();
  const agents = await createRepo();
  const serving = await createRepo({ recipe: { run: 'sleep 1; exit 3' } });
  const setting = await createRepo({ recipe: { setup: 'exit 2', run: 'true' } });
  let launched: LaunchedApp | undefined;
  try {
    launched = await launchApp(shim.env);
    const { app, window: page } = launched;
    const projects = [
      await addProject(launched, agents.root),
      await addProject(launched, serving.root),
      await addProject(launched, setting.root),
    ] as const;
    await approveRecipe(page, projects[1]);
    await approveRecipe(page, projects[2]);

    const made: Record<string, WorkspaceInfo> = {};
    for (const [project, name] of [
      [projects[0], 'Billing approval'],
      [projects[0], 'Rounding question'],
      [projects[0], 'Invoice result'],
      [projects[0], 'Quota error'],
      [projects[0], 'Migration stopped'],
      [projects[0], 'Typed by hand'],
      [projects[1], 'Server down'],
      [projects[2], 'Setup failed'],
    ] as const) {
      made[name] = await createWorkspace(page, project, name);
    }
    const names = Object.keys(made);
    expect(names).toHaveLength(8);

    // Creating a workspace runs its setup first, so a row is usable only a moment later.
    await expect(tree(page).locator('button[data-needs]')).toHaveCount(8);

    // A ninth, archived at once: a row that is not usable keeps the same box.
    await createWorkspace(page, projects[0], 'Shelved');
    await tree(page).getByRole('button', { name: 'Archive Shelved' }).click();
    await tree(page).locator('summary').click();
    await expect(rowOf(page, 'Shelved')).toHaveAttribute('data-archived', 'true');
    await expect(rowOf(page, 'Shelved')).not.toHaveAttribute('data-needs');

    // A row's height, in every state any step below passes through.
    const heights = new Set<number>();
    const checkHeights = async () => {
      const boxes = Object.values(await rowBoxes(page));
      expect(boxes).toHaveLength(9);
      for (const box of boxes) heights.add(box.height);
      expect([...heights]).toHaveLength(1);
    };
    await checkHeights();

    /** Sends a command to the fixture agent the way a test types into the focused terminal. */
    const say = (command: string) => typeInTerminal(page, command);
    const level = (name: string) => rowOf(page, name).getAttribute('data-needs');

    // Approval: working now, blocked later, while it is not on screen.
    await startSession(page, 'Billing approval', 'Claude Code');
    await say('state=working');
    await expect(rowOf(page, 'Billing approval')).toHaveAttribute('data-needs', 'none');
    await expect
      .poll(() => reading(rowOf(page, 'Billing approval'), 'Billing approval'))
      .toBe('working');
    await checkHeights();

    // A question: blocked at once.
    await startSession(page, 'Rounding question', 'Claude Code');
    await say(`state=blocked:kind=question:msg=${encode(question)}`);
    await expect.poll(() => level('Rounding question')).toBe('blocked');
    await checkHeights();

    // A turn that ends: working, seen from another row, and a result later.
    await startSession(page, 'Invoice result', 'Claude Code');
    await say('state=working');
    await expect
      .poll(() => reading(rowOf(page, 'Invoice result'), 'Invoice result'))
      .toBe('working');
    await checkHeights();

    // An error report.
    await startSession(page, 'Quota error', 'Claude Code');
    // The result row is no longer selected: it still says working, and nothing is needed.
    await expect(rowOf(page, 'Invoice result')).toHaveAttribute('data-needs', 'none');
    const working = await reading(rowOf(page, 'Invoice result'), 'Invoice result');
    expect(working).toBe('working');
    await say(`state=error:msg=${encode(rateLimit)}`);
    await expect.poll(() => level('Quota error')).toBe('ready');
    await checkHeights();

    // An agent that dies mid-turn, without a report.
    await startSession(page, 'Migration stopped', 'Claude Code');
    await say('state=working');
    await expect
      .poll(() => reading(rowOf(page, 'Migration stopped'), 'Migration stopped'))
      .toBe('working');
    await checkHeights();
    await say('crash');
    await expect.poll(() => level('Migration stopped')).toBe('ready');
    await checkHeights();

    // A program the user ran by hand reports: a claim, whoever it says it is.
    await startSession(page, 'Typed by hand', 'Terminal');
    await say(statusAgentCommand);
    await waitForTerminal(page, /status protocol \w+/);
    await say('state=blocked:kind=permission');
    await expect.poll(() => level('Typed by hand')).toBe('claim');
    await checkHeights();
    // The terminal's own line says the same word.
    await expect(
      page.getByRole('list', { name: 'Typed by hand sessions' }).getByRole('listitem'),
    ).toContainText('claim');

    // Both services and setup ended on their own before any of this.
    await expect.poll(() => level('Server down')).toBe('ready');
    await expect.poll(() => level('Setup failed')).toBe('ready');
    await checkHeights();

    const reporter = basename(process.execPath).slice(0, 15);
    const sessions = await listSessions(page);
    const sessionOf = (name: string) => {
      const session = sessions.find((candidate) => candidate.workspaceId === made[name]?.id);
      if (!session) throw new Error(`no session in ${name}`);
      return session;
    };

    // Events in the background must not move anything: the agents of two rows that are not
    // on screen change state.
    const before = await rowBoxes(page);
    const blockedReport = `state=blocked:kind=permission:msg=${encode(approval)}`;
    await page.evaluate(
      ([approvalSession, resultSession, report]) => {
        window.disnodo.terminal.input(approvalSession, `${report}\r`);
        window.disnodo.terminal.input(resultSession, 'state=done\r');
      },
      [sessionOf('Billing approval').id, sessionOf('Invoice result').id, blockedReport] as const,
    );
    await expect.poll(() => level('Billing approval')).toBe('blocked');
    await expect.poll(() => level('Invoice result')).toBe('ready');
    expect(await rowBoxes(page)).toEqual(before);
    await checkHeights();

    // The readings, on rows that are not selected: the claim's row is selected for the
    // others and another row for the claim.
    const expectations = [
      ['Billing approval', `approve ${approval}`, 'blocked', 'approve'],
      ['Rounding question', `answer ${question}`, 'blocked', 'answer'],
      ['Invoice result', 'result turn ended', 'ready', 'result'],
      ['Quota error', `error ${rateLimit}`, 'ready', 'error'],
      ['Migration stopped', 'stopped ended mid-turn, no report', 'ready', 'stopped'],
      ['Server down', 'server exit 3', 'ready', 'server'],
      ['Setup failed', 'setup failed, exit 2', 'ready', 'setup'],
    ] as const;
    const claim = [
      'Typed by hand',
      `claim ${reporter} says "needs approval"`,
      'claim',
      'claim',
    ] as const;
    const verify = async ([name, text, needs, words]: readonly [
      string,
      string,
      string,
      string,
    ]) => {
      const row = rowOf(page, name);
      await expect(row).not.toHaveAttribute('aria-current', 'true');
      expect(await reading(row, name), name).toBe(text);
      await expect(row).toHaveAttribute('data-needs', needs);
      // The marks name the words they stand for.
      await expect(row.getByRole('img', { name: words, exact: true })).toHaveCount(1);
    };
    // The seven readings and the claim, as they print, with working: nine different texts.
    // The claim is read with another row selected, as it was selected itself until now.
    const seen = await Promise.all(expectations.map(([name]) => reading(rowOf(page, name), name)));
    await rowOf(page, 'Server down').click();
    seen.push(await reading(rowOf(page, claim[0]), claim[0]), working);
    expect(new Set(seen).size, `readings: ${seen.join(' | ')}`).toBe(9);
    await rowOf(page, claim[0]).click();
    for (const row of expectations) await verify(row);
    await rowOf(page, 'Server down').click();
    await verify(claim);
    // A forged report never shows as blocked, on the row or anywhere in the sidebar.
    const handRow = rowOf(page, 'Typed by hand');
    await expect(handRow).toHaveAttribute('data-needs', 'claim');
    await expect(
      handRow.locator('svg[data-state="attention"], svg[data-state="paused"]'),
    ).toHaveCount(0);
    await expect(handRow.locator('svg[data-state="need-claim"]')).toHaveCount(1);
    await expect(handRow.getByRole('img', { name: /approve|answer|sign in|input/ })).toHaveCount(0);
    expect(sessionOf('Typed by hand').programs.map(({ source, state }) => [source, state])).toEqual(
      [['unverified', 'blocked']],
    );
    // The blocked row, by contrast, does carry the blocked mark.
    const blocked = rowOf(page, 'Billing approval');
    await expect(blocked.locator('svg[data-state="attention"]')).toHaveCount(1);
    await expect(blocked.locator('svg[data-state="paused"]')).toHaveCount(1);
    await checkHeights();

    // What the window paints with all of this on screen, in both appearances: with a
    // row selected and another under the pointer, so text meets the selected and the hover ground.
    const captureDir = process.env['DISNODO_CAPTURE_DIR'];
    if (captureDir) await mkdir(captureDir, { recursive: true });
    for (const theme of ['light', 'dark'] as const) {
      await useColorScheme(app, page, theme);
      await inAppearance(page, theme);
      for (const view of views) {
        await rowOf(page, view.selected).click();
        await rowOf(page, view.hovered).hover();
        await painted(page);
        const measured = await measureContrast(page);
        const where = `${theme}, ${view.selected} selected, ${view.hovered} hovered`;
        expect(measured.filter(isBelow), where).toEqual([]);
        // The measure must have met every kind of ink and ground this state puts on screen.
        expect(
          measured.filter(({ kind }) => kind === 'glyph').map(({ sample }) => sample),
          where,
        ).toEqual(
          expect.arrayContaining([
            'attention',
            'paused',
            'need-ready',
            'need-claim',
            'idle',
            'failure',
          ]),
        );
        const words = measured.filter(({ kind }) => kind === 'text').map(({ sample }) => sample);
        for (const word of [
          'approve',
          'answer',
          'result',
          'error',
          'stopped',
          'server',
          'setup',
          'claim',
        ])
          expect(words, where).toContain(word);
        expect(
          measured.map(({ ground }) => ground),
          where,
        ).toEqual(expect.arrayContaining(['selected', 'hover', 'plain']));
      }
      if (captureDir) {
        await rowOf(page, 'Typed by hand').click();
        await page.mouse.move(700, 400);
        await painted(page);
        await capture(app, page, join(captureDir, `attention-${theme}.png`));
      }
    }
  } finally {
    try {
      // Agents still running would make closing the window ask to confirm, and that
      // question would hide why the test failed.
      await launched?.window
        .evaluate(async () => {
          for (const { id } of await window.disnodo.terminal.list())
            await window.disnodo.terminal.kill(id);
        })
        .catch(() => undefined);
      await launched?.close();
    } finally {
      await shim.remove();
      await Promise.all([agents, serving, setting].map((repo) => repo.remove()));
    }
  }
});

test('a program that says it works and goes quiet is told apart from one that is working', async () => {
  const shim = await createAgentShim();
  let launched: LaunchedWorkspace | undefined;
  try {
    launched = await launchWorkspace(
      { ...shim.env, DISNODO_QUIET_AFTER_MS: '1500' },
      { terminal: false },
    );
    const { window: page } = launched;
    const row = rowOf(page, 'Fixture work');
    await openTerminal(page, 'Claude Code');
    await waitForTerminal(page, /status protocol supported/);
    await typeInTerminal(page, 'state=working');
    await expect.poll(() => reading(row, 'Fixture work')).toBe('working');
    await expect(row.getByRole('img', { name: 'Claude Code working', exact: true })).toHaveCount(1);

    // The fixture prints nothing from here on.
    const minute = (time: number) =>
      new Date(time).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    const started = Date.now();
    await expect.poll(() => reading(row, 'Fixture work')).toMatch(/^no output since \d\d:\d\d$/);
    const clock = (await reading(row, 'Fixture work')).slice('no output since '.length);
    expect([minute(started - 5_000), minute(started), minute(Date.now())]).toContain(clock);
    await expect(row.getByRole('img', { name: 'Claude Code quiet', exact: true })).toHaveCount(1);

    // Output of any kind ends it.
    await typeInTerminal(page, 'bel');
    await expect.poll(() => reading(row, 'Fixture work')).toBe('working');
    await expect(row.getByRole('img', { name: 'Claude Code working', exact: true })).toHaveCount(1);

    await typeInTerminal(page, 'quit');
    await waitForTerminal(page, /bye[\s\S]*\$/);
  } finally {
    try {
      await launched?.close();
    } finally {
      await shim.remove();
    }
  }
});
