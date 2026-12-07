import { mkdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { createAgentShim, statusAgentCommand } from './agent-shim';
import { capture, useColorScheme } from './capture';
import { measureContrast, type Measurement } from './contrast';
import { dumpStyles } from './style-dump';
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

// M2's gate in the real window: eight workspaces, each in one state the sidebar
// must tell apart, read on unselected rows.

const encode = (text: string) => Buffer.from(text).toString('base64');
const approval = 'Run pnpm add stripe';
const question = 'Round half-even or half-up?';
const rateLimit = 'Rate limited';

const tree = (page: Page) => page.getByRole('navigation', { name: 'Workspaces' });
/** A workspace's row button is the first thing in its list item. A session's sits in the item itself. */
const workspaceRows = 'li > div > button:first-child';
const rowOf = (page: Page, name: string): Locator =>
  tree(page)
    .locator(workspaceRows)
    .filter({ has: page.getByText(name, { exact: true }) });

async function reading(row: Locator, name: string): Promise<string> {
  const text = await row.evaluate((button) => button.textContent);
  expect(text.startsWith(name)).toBe(true);
  return text.slice(name.length);
}

const listSessions = (page: Page): Promise<TerminalSessionInfo[]> =>
  page.evaluate(() => window.disnodo.terminal.list());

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

const transparent = 'rgba(0, 0, 0, 0)';
const paletteChord = process.platform === 'darwin' ? 'Meta+k' : 'Control+Shift+p';

/** Through the palette: setting the attribute by hand would skip the switch the user has. */
async function chooseLook(page: Page, command: string): Promise<void> {
  await page.keyboard.press(paletteChord);
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(palette.getByRole('combobox')).toBeFocused();
  await page.keyboard.type(command);
  await expect(palette.getByRole('option').first()).toContainText(/look/);
  await page.keyboard.press('Enter');
  await expect(palette).toBeHidden();
}

const inAppearance = async (page: Page, theme: 'light' | 'dark') => {
  await page.waitForFunction(
    (dark) => matchMedia('(prefers-color-scheme: dark)').matches === dark,
    theme === 'dark',
  );
  await painted(page);
};

const painted = (page: Page) =>
  page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );

/** Each entry names its measured ratio. */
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

const views = [
  { selected: 'Server down', hovered: 'Billing approval' },
  { selected: 'Typed by hand', hovered: 'Typed by hand' },
] as const;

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

    // The placeholder for a workspace that is not made yet has the same box.
    await tree(page)
      .getByRole('button', { name: `New workspace in ${projects[0].name}`, exact: true })
      .click();
    const draft = tree(page).locator('[data-draft]');
    expect((await draft.boundingBox())?.height).toBe([...heights][0]);
    await rowOf(page, 'Billing approval').click();
    await expect(draft).toHaveCount(0);

    const say = (command: string) => typeInTerminal(page, command);
    const level = (name: string) => rowOf(page, name).getAttribute('data-needs');

    await startSession(page, 'Billing approval', 'Claude Code');
    await say('state=working');
    await expect(rowOf(page, 'Billing approval')).toHaveAttribute('data-needs', 'none');
    await expect
      .poll(() => reading(rowOf(page, 'Billing approval'), 'Billing approval'))
      .toBe('working');
    await checkHeights();

    await startSession(page, 'Rounding question', 'Claude Code');
    await say(`state=blocked:kind=question:msg=${encode(question)}`);
    await expect.poll(() => level('Rounding question')).toBe('blocked');
    await checkHeights();

    await startSession(page, 'Invoice result', 'Claude Code');
    await say('state=working');
    await expect
      .poll(() => reading(rowOf(page, 'Invoice result'), 'Invoice result'))
      .toBe('working');
    await checkHeights();

    await startSession(page, 'Quota error', 'Claude Code');
    await expect(rowOf(page, 'Invoice result')).toHaveAttribute('data-needs', 'none');
    const working = await reading(rowOf(page, 'Invoice result'), 'Invoice result');
    expect(working).toBe('working');
    await say(`state=error:msg=${encode(rateLimit)}`);
    await expect.poll(() => level('Quota error')).toBe('ready');
    await checkHeights();

    await startSession(page, 'Migration stopped', 'Claude Code');
    await say('state=working');
    await expect
      .poll(() => reading(rowOf(page, 'Migration stopped'), 'Migration stopped'))
      .toBe('working');
    await checkHeights();
    await say('crash');
    await expect.poll(() => level('Migration stopped')).toBe('ready');
    await checkHeights();

    await startSession(page, 'Typed by hand', 'Terminal');
    await say(statusAgentCommand);
    await waitForTerminal(page, /status protocol \w+/);
    await say('state=blocked:kind=permission');
    await expect.poll(() => level('Typed by hand')).toBe('claim');
    await checkHeights();
    await expect(
      page.getByRole('list', { name: 'Typed by hand sessions' }).getByRole('listitem'),
    ).toContainText('claim');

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
      await expect(row.getByRole('img', { name: words, exact: true })).toHaveCount(1);
    };
    const seen = await Promise.all(expectations.map(([name]) => reading(rowOf(page, name), name)));
    await rowOf(page, 'Server down').click();
    seen.push(await reading(rowOf(page, claim[0]), claim[0]), working);
    expect(new Set(seen).size, `readings: ${seen.join(' | ')}`).toBe(9);
    await rowOf(page, claim[0]).click();
    for (const row of expectations) await verify(row);
    await rowOf(page, 'Server down').click();
    await verify(claim);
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
    const blocked = rowOf(page, 'Billing approval');
    await expect(blocked.locator('svg[data-state="attention"]')).toHaveCount(1);
    await expect(blocked.locator('svg[data-state="paused"]')).toHaveCount(1);
    await checkHeights();

    const captureDir = process.env['DISNODO_CAPTURE_DIR'];
    if (captureDir) await mkdir(captureDir, { recursive: true });
    // Buttons cross-fade for 120 ms when the appearance or the look changes. Without
    // motion the colours are final at once, so no measurement reads a mixed one.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const readAppearances = async (look: 'graphite' | 'timetable') => {
      const suffix = look === 'graphite' ? '' : `-${look}`;
      for (const theme of ['light', 'dark'] as const) {
        await useColorScheme(app, page, theme);
        await inAppearance(page, theme);
        for (const view of views) {
          await rowOf(page, view.selected).click();
          await rowOf(page, view.hovered).hover();
          await painted(page);
          const measured = await measureContrast(page);
          const where = `${look}, ${theme}, ${view.selected} selected, ${view.hovered} hovered`;
          expect(measured.filter(isBelow), where).toEqual([]);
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
          await capture(app, page, join(captureDir, `attention${suffix}-${theme}.png`));
          await dumpStyles(page, join(captureDir, `styles${suffix}-${theme}.json`));
        }
      }
    };
    await readAppearances('graphite');

    const graphiteBoxes = await rowBoxes(page);
    // xterm paints the theme's background on the element that wraps its scrolling viewport.
    const terminalBackground = () =>
      page
        .locator('[data-testid="terminal"]:visible .xterm-scrollable-element')
        .evaluate((screen) => screen.style.backgroundColor);
    const tokenAsColour = (name: string) =>
      page.evaluate((token) => {
        const probe = document.body.appendChild(document.createElement('div'));
        probe.style.backgroundColor = getComputedStyle(document.documentElement)
          .getPropertyValue(token)
          .trim();
        const colour = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return colour;
      }, name);

    const graphiteTerminal = await terminalBackground();
    await chooseLook(page, 'Timetable');
    await expect(page.locator('html')).toHaveAttribute('data-look', 'timetable');
    await expect.poll(terminalBackground).toBe(await tokenAsColour('--terminal-background'));
    expect(await terminalBackground()).not.toBe(graphiteTerminal);
    expect(await rowBoxes(page)).toEqual(graphiteBoxes);

    await expect(page.locator('[data-head]')).toHaveCount(1);
    await expect(rowOf(page, 'Billing approval').locator('[data-head]')).toHaveCount(1);
    const grounds = await page.evaluate(() =>
      [...document.querySelectorAll('[data-level]')].map((word) => ({
        head: word.hasAttribute('data-head'),
        background: getComputedStyle(word).backgroundColor,
      })),
    );
    expect(grounds.filter(({ head }) => head).map(({ background }) => background)).not.toContain(
      transparent,
    );
    expect(grounds.filter(({ head }) => !head).length).toBeGreaterThan(1);
    expect(grounds.filter(({ head }) => !head).map(({ background }) => background)).toEqual(
      grounds.filter(({ head }) => !head).map(() => transparent),
    );

    for (const [voice, stretch] of [
      ['label', '75%'],
      ['key', '62%'],
    ] as const) {
      const voices = await page.evaluate(
        (role) =>
          [...document.querySelectorAll(`[data-voice="${role}"]`)]
            .filter((element) => element.checkVisibility())
            .map((element) => {
              const style = getComputedStyle(element);
              return { transform: style.textTransform, stretch: style.fontStretch };
            }),
        voice,
      );
      expect(voices.length, voice).toBeGreaterThan(0);
      expect(voices, voice).toEqual(voices.map(() => ({ transform: 'uppercase', stretch })));
    }

    // A font without a width axis draws both widths alike, so this also waits for Archivo to load.
    const widthRatio = () =>
      page.evaluate(() => {
        const measure = (stretch: string) => {
          const probe = document.body.appendChild(document.createElement('span'));
          probe.style.cssText = `position:absolute;white-space:pre;font-stretch:${stretch}`;
          probe.textContent = 'WORKSPACES';
          const { width } = probe.getBoundingClientRect();
          probe.remove();
          return width;
        };
        return measure('100%') / measure('75%');
      });
    await expect.poll(widthRatio).toBeGreaterThanOrEqual(1.1);

    await readAppearances('timetable');

    await chooseLook(page, 'Graphite');
    await expect(page.locator('html')).not.toHaveAttribute('data-look');
    await expect.poll(terminalBackground).toBe(graphiteTerminal);
    expect(graphiteTerminal).toBe(await tokenAsColour('--terminal-background'));
    expect(await rowBoxes(page)).toEqual(graphiteBoxes);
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

    const minute = (time: number) =>
      new Date(time).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    const started = Date.now();
    await expect.poll(() => reading(row, 'Fixture work')).toMatch(/^no output since \d\d:\d\d$/);
    const clock = (await reading(row, 'Fixture work')).slice('no output since '.length);
    expect([minute(started - 5_000), minute(started), minute(Date.now())]).toContain(clock);
    await expect(row.getByRole('img', { name: 'Claude Code quiet', exact: true })).toHaveCount(1);
    await expect(page.locator('[data-head]')).toHaveCount(0);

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
