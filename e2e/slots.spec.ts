import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { createAgentShim } from './agent-shim';
import { capture, useColorScheme } from './capture';
import { launchApp, type LaunchedApp } from './launch';
import {
  chooseLook,
  inAppearance,
  listSessions,
  paletteChord,
  rowBoxes,
  rowOf,
  runFromPalette,
  startSession,
  tree,
  workspaceRows,
} from './sidebar-helpers';
import { killSessions, terminalText, testShellEnv, waitForTerminal } from './terminal-helpers';
import {
  addProject,
  approveRecipe,
  createRepo,
  createWorkspace,
  type FixtureRepo,
} from './workspace';
import type { TerminalSessionId } from '../src/shared/terminal';
import type { ProjectInfo, WorkspaceInfo } from '../src/shared/workspace';

const encode = (text: string) => Buffer.from(text).toString('base64');
const mac = process.platform === 'darwin';
const slotChord = (slot: number) => `${mac ? 'Meta' : 'Alt'}+${slot}`;

interface Slots {
  readonly launched: LaunchedApp;
  readonly app: ElectronApplication;
  readonly page: Page;
  readonly projects: readonly ProjectInfo[];
  readonly made: ReadonlyMap<string, WorkspaceInfo>;
}

interface Plan {
  readonly projects: number;
  readonly workspaces: readonly (readonly [project: number, name: string])[];
}

async function withSlots(plan: Plan, body: (slots: Slots) => Promise<void>): Promise<void> {
  const shim = await createAgentShim();
  const repos: FixtureRepo[] = [];
  let launched: LaunchedApp | undefined;
  try {
    for (let index = 0; index < plan.projects; index++) repos.push(await createRepo());
    launched = await launchApp(shim.env);
    const { app, window: page } = launched;
    const projects: ProjectInfo[] = [];
    for (const repo of repos) projects.push(await addProject(launched, repo.root));
    const made = new Map<string, WorkspaceInfo>();
    for (const [index, name] of plan.workspaces) {
      const project = projects[index];
      if (!project) throw new Error(`no project ${index}`);
      made.set(name, await createWorkspace(page, project, name));
    }
    await expect(rows(page)).toHaveCount(plan.workspaces.length);
    await body({ launched, app, page, projects, made });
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

const rows = (page: Page) => tree(page).locator(`${workspaceRows}:not([data-archived])`);
const rowTitles = (page: Page) =>
  rows(page).evaluateAll((buttons) => buttons.map((button) => button.getAttribute('title')));
const selectedTitle = (page: Page) =>
  tree(page).locator(`${workspaceRows}[aria-current]`).getAttribute('title');
const heightOf = async (page: Page, index: number) =>
  (await rows(page).nth(index).boundingBox())?.height;

/** Playwright computes names itself; this is the one Chromium gives assistive technology. */
async function accessibleName(page: Page, index: number): Promise<string> {
  const session = await page.context().newCDPSession(page);
  try {
    const { result } = await session.send('Runtime.evaluate', {
      expression: `document.querySelectorAll('nav ${workspaceRows}')[${index}]`,
    });
    if (!result.objectId) throw new Error(`no row ${index}`);
    const { nodes } = await session.send('Accessibility.getPartialAXTree', {
      objectId: result.objectId,
      fetchRelatives: false,
    });
    const name: unknown = nodes[0]?.name?.value;
    if (typeof name !== 'string') throw new Error(`row ${index} has no accessible name`);
    return name;
  } finally {
    await session.detach();
  }
}

const say = (page: Page, session: TerminalSessionId, line: string) =>
  page.evaluate(
    ([id, text]) => {
      window.disnodo.terminal.input(id, `${text}\r`);
    },
    [session, line] as const,
  );

async function sessionIn(page: Page, workspace: WorkspaceInfo) {
  const session = (await listSessions(page)).find(
    ({ workspaceId }) => workspaceId === workspace.id,
  );
  if (!session) throw new Error(`no session in ${workspace.name}`);
  return session;
}

const focusNow = (page: Page) =>
  page.evaluate(() => {
    const element = document.activeElement;
    const terminal = element?.closest('[data-testid="terminal"]');
    return {
      element: element?.tagName.toLowerCase() ?? 'none',
      inTerminal: Boolean(terminal),
      terminalVisible: terminal?.checkVisibility() ?? false,
      terminalText: terminal?.querySelector('.xterm-rows')?.textContent ?? '',
    };
  });

/**
 * Keys with no wait between them: a number is that slot's chord, 'Enter' is
 * Enter, and any other text is typed letter by letter. Playwright's keyboard
 * waits for each key, which gives the window a frame to move focus; a fast
 * typist, or a busy window, does not.
 */
async function burst(page: Page, ...keys: readonly (number | string)[]): Promise<void> {
  const session = await page.context().newCDPSession(page);
  const held = mac
    ? { code: 'MetaLeft', key: 'Meta', virtualKey: 91, bit: 4 }
    : { code: 'AltLeft', key: 'Alt', virtualKey: 18, bit: 1 };
  const key = (
    type: 'rawKeyDown' | 'keyDown' | 'keyUp',
    code: string,
    name: string,
    virtualKey: number,
    modifiers: number,
    text?: string,
  ) =>
    session.send('Input.dispatchKeyEvent', {
      type,
      code,
      key: name,
      windowsVirtualKeyCode: virtualKey,
      modifiers,
      ...(text ? { text, unmodifiedText: text } : {}),
    });
  const chord = (slot: number) => {
    const digit = [`Digit${slot}`, String(slot), 48 + slot] as const;
    return [
      key('rawKeyDown', held.code, held.key, held.virtualKey, held.bit),
      key('rawKeyDown', ...digit, held.bit),
      key('keyUp', ...digit, held.bit),
      key('keyUp', held.code, held.key, held.virtualKey, 0),
    ];
  };
  const enter = () => [
    key('keyDown', 'Enter', 'Enter', 13, 0, '\r'),
    key('keyUp', 'Enter', 'Enter', 13, 0),
  ];
  const letters = (text: string) =>
    Array.from(text).flatMap((letter) => {
      const upper = letter.toUpperCase();
      const press = [`Key${upper}`, letter, upper.charCodeAt(0)] as const;
      return [key('keyDown', ...press, 0, letter), key('keyUp', ...press, 0)];
    });
  try {
    await Promise.all(
      keys.flatMap((next) => {
        if (typeof next === 'number') return chord(next);
        return next === 'Enter' ? enter() : letters(next);
      }),
    );
  } finally {
    await session.detach();
  }
}

const interleaved = [
  [0, 'A1'],
  [1, 'B1'],
  [0, 'A2'],
  [1, 'B2'],
  [0, 'A3'],
  [1, 'B3'],
  [0, 'A4'],
  [1, 'B4'],
  [0, 'A5'],
  [1, 'B5'],
] as const;
const onRail = ['A1', 'A2', 'A3', 'A4', 'A5', 'B1', 'B2', 'B3', 'B4', 'B5'];

test('a second workspace brings digits, in both looks and appearances, without changing the row', async () => {
  await withSlots({ projects: 1, workspaces: [[0, 'One']] }, async ({ app, page, projects }) => {
    const drawn = () =>
      page.evaluate(
        (selector) =>
          [...document.querySelectorAll(`nav ${selector}`)].map((button) => {
            const digit = getComputedStyle(button, '::before');
            const probe = button.appendChild(document.createElement('span'));
            probe.style.color = 'var(--text-tertiary)';
            const tertiary = getComputedStyle(probe).color;
            probe.remove();
            return {
              slot: button.getAttribute('data-slot'),
              content: digit.content,
              colour: digit.color,
              tertiary,
            };
          }),
        workspaceRows,
      );

    // The key works with one workspace, so it is announced. Only the digit waits for a second.
    await expect(rows(page).first()).toHaveAttribute('aria-keyshortcuts', slotChord(1));
    expect((await drawn()).map(({ content }) => content)).toEqual(['none']);
    const alone = await heightOf(page, 0);

    await createWorkspace(page, projects[0]!, 'Two');
    await createWorkspace(page, projects[0]!, 'Three');
    await expect(rows(page)).toHaveCount(3);
    for (const [index, row] of (await rows(page).all()).entries()) {
      await expect(row).toHaveAttribute('data-slot', String(index + 1));
      await expect(row).toHaveAttribute('aria-keyshortcuts', slotChord(index + 1));
    }
    for (const index of [0, 1, 2]) expect(await heightOf(page, index)).toBe(alone);

    const withDigit = await accessibleName(page, 1);
    expect(withDigit).toContain('Two');
    await rows(page)
      .nth(1)
      .evaluate((button) => {
        button.removeAttribute('data-slot');
      });
    const withoutDigit = await accessibleName(page, 1);
    await rows(page)
      .nth(1)
      .evaluate((button) => {
        button.setAttribute('data-slot', '2');
      });
    expect(withDigit).toBe(withoutDigit);
    await expect(page.getByRole('button', { name: withDigit, exact: true })).toHaveCount(1);

    for (const look of ['Graphite', 'Timetable'] as const) {
      if (look === 'Timetable') await chooseLook(page, 'Timetable');
      for (const theme of ['light', 'dark'] as const) {
        await useColorScheme(app, page, theme);
        await inAppearance(page, theme);
        const where = `${look}, ${theme}`;
        const digits = await drawn();
        expect(digits, where).toHaveLength(3);
        for (const digit of digits) {
          expect(digit.content, where).toMatch(new RegExp(`^"${digit.slot}"`));
          expect(digit.colour, where).toBe(digit.tertiary);
        }
      }
    }
  });
});

test('Alt n reaches row n, the same row before and after background reports, and the digits follow the rail', async () => {
  await withSlots({ projects: 2, workspaces: interleaved }, async ({ app, page, made }) => {
    const titles = await rowTitles(page);
    expect(titles).toEqual(onRail.map((name) => made.get(name)?.displayPath));
    for (const [index, row] of (await rows(page).all()).entries()) {
      if (index < 9) await expect(row).toHaveAttribute('data-slot', String(index + 1));
      else await expect(row).not.toHaveAttribute('data-slot');
    }

    const reach = async () => {
      const reached: (string | null)[] = [];
      for (let slot = 1; slot <= 9; slot++) {
        await page.keyboard.press(slotChord(slot));
        await expect(rows(page).nth(slot - 1)).toHaveAttribute('aria-current', 'true');
        reached.push(await selectedTitle(page));
      }
      return reached;
    };
    const before = await reach();
    expect(before).toEqual(titles.slice(0, 9));

    const busy = ['B5', 'A2', 'B1'] as const;
    for (const name of busy) await startSession(page, name, 'Claude Code');
    await startSession(page, 'A4', 'Terminal');
    const reports = [
      ['B5', `state=blocked:kind=permission:msg=${encode('Run pnpm add stripe')}`, 'blocked'],
      ['A2', 'state=done', 'ready'],
      ['B1', `state=blocked:kind=question:msg=${encode('Half-even or half-up?')}`, 'blocked'],
    ] as const;
    for (const [name, report] of reports)
      await say(page, (await sessionIn(page, made.get(name)!)).id, report);
    for (const [name, , expected] of reports)
      await expect.poll(() => rowOf(page, name).getAttribute('data-needs')).toBe(expected);

    expect(await rowTitles(page)).toEqual(titles);
    expect(await reach()).toEqual(before);

    const captureDir = process.env['DISNODO_CAPTURE_DIR'];
    if (captureDir) {
      await mkdir(captureDir, { recursive: true });
      await rows(page).nth(5).click();
      await page.mouse.move(700, 500);
      // Buttons cross-fade for 120 ms when the appearance or the look changes.
      await page.emulateMedia({ reducedMotion: 'reduce' });
      for (const [look, suffix] of [
        ['Graphite', ''],
        ['Timetable', '-timetable'],
      ] as const) {
        if (look === 'Timetable') await chooseLook(page, 'Timetable');
        for (const theme of ['light', 'dark'] as const) {
          await useColorScheme(app, page, theme);
          await inAppearance(page, theme);
          await capture(app, page, join(captureDir, `slots${suffix}-${theme}.png`));
        }
      }
    }
  });
});

test('typing 60 characters while eight reports arrive moves no row, no terminal and no focus', async () => {
  const others = ['Fox', 'Owl', 'Elk', 'Yak'];
  const plan = [[0, 'Typing'], ...others.map((name) => [0, name] as const)] as const;
  await withSlots({ projects: 1, workspaces: plan }, async ({ page, made }) => {
    for (const name of others) await startSession(page, name, 'Claude Code');
    await startSession(page, 'Typing', 'Terminal');
    const input = page.locator('[data-testid="terminal"]:visible textarea');
    await input.focus();

    const typed = 'quick-brown-fox_jumps:over;the=lazy.dog/0123456789+ABCDEFGHI';
    expect(typed).toHaveLength(60);
    const terminalBox = () => page.locator('[data-testid="terminal"]:visible').boundingBox();
    const readings = () =>
      Promise.all(others.map((name) => rowOf(page, name).evaluate((row) => row.textContent)));
    const [boxesBefore, terminalBefore, readingsBefore] = [
      await rowBoxes(page),
      await terminalBox(),
      await readings(),
    ];
    const focusBefore = await page.evaluateHandle(() => document.activeElement);
    const sessions = await Promise.all(others.map((name) => sessionIn(page, made.get(name)!)));

    const events = [
      ...sessions.map((session) => [session.id, 'state=working'] as const),
      ...sessions.map(
        (session, index) =>
          [
            session.id,
            `state=blocked:kind=question:msg=${encode(`Question ${index + 1}`)}`,
          ] as const,
      ),
    ];
    expect(events).toHaveLength(8);
    let count = 0;
    let typedAtFirstReport: number | undefined;
    const typing = (async () => {
      for (const char of typed) {
        await page.keyboard.type(char);
        count++;
        await page.waitForTimeout(20);
      }
    })();
    const sending = (async () => {
      await page.waitForTimeout(150);
      for (const [id, line] of events) {
        await say(page, id, line);
        await page.waitForTimeout(120);
      }
    })();
    const watching = (async () => {
      for (let tries = 0; typedAtFirstReport === undefined && tries < 1_000; tries++) {
        const now = await readings();
        if (now.some((reading, index) => reading !== readingsBefore[index])) {
          typedAtFirstReport = count;
        } else await page.waitForTimeout(5);
      }
    })();
    await Promise.all([typing, sending, watching]);

    expect(typedAtFirstReport, 'a report showed before the last character').toBeLessThan(60);
    for (const [index, name] of others.entries()) {
      await expect.poll(() => rowOf(page, name).getAttribute('data-needs')).toBe('blocked');
      await expect(rowOf(page, name)).toContainText(`Question ${index + 1}`);
    }

    expect(await rowBoxes(page)).toEqual(boxesBefore);
    expect(await terminalBox()).toEqual(terminalBefore);
    expect(await focusBefore.evaluate((element) => element === document.activeElement)).toBe(true);
    expect(await focusBefore.evaluate((element) => element?.tagName)).toBe('TEXTAREA');
    expect(await terminalText(page)).toContain(typed);
  });
});

test('keys typed straight after a jump never reach the terminal that was left', async () => {
  await withSlots(
    {
      projects: 1,
      workspaces: [
        [0, 'First'],
        [0, 'Second'],
        [0, 'Empty'],
        [0, 'Gone'],
      ],
    },
    async ({ app, launched, page, made, projects }) => {
      await startSession(page, 'First', 'Terminal');
      await page.keyboard.type('echo tag-first\n');
      await waitForTerminal(page, /tag-first\s*tag-first/);
      await startSession(page, 'Second', 'Terminal');
      await page.keyboard.type('echo tag-second\n');
      await waitForTerminal(page, /tag-second\s*tag-second/);

      const toFirst = async () => {
        await page.keyboard.press(slotChord(1));
        await expect.poll(async () => (await focusNow(page)).terminalText).toContain('tag-first');
      };
      // A hidden terminal is not repainted, so what First received shows once it is back
      // on screen. The sentinel proves the screen was read after that repaint.
      const firstReceived = async (sentinel: string) => {
        await toFirst();
        await page.keyboard.type(sentinel);
        await waitForTerminal(page, new RegExp(sentinel));
        return terminalText(page);
      };

      await toFirst();
      await burst(page, 2, 'qqa');
      await expect(rows(page).nth(1)).toHaveAttribute('aria-current', 'true');
      await waitForTerminal(page, /tag-second\s*\S*\$ qqa/);
      expect(await focusNow(page)).toMatchObject({ element: 'textarea', terminalVisible: true });
      expect(await firstReceived('back-a')).not.toContain('qq');

      // Empty has no session, so nothing takes focus from the terminal that is hidden.
      await burst(page, 3, 'qqb');
      await expect(rows(page).nth(2)).toHaveAttribute('aria-current', 'true');
      expect((await focusNow(page)).inTerminal).toBe(false);
      expect(await firstReceived('back-b')).not.toContain('qq');

      // The palette's route to the same workspace, with the letters behind Enter.
      await page.keyboard.press(paletteChord);
      const palette = page.getByRole('dialog', { name: 'Command palette' });
      await expect(palette.getByRole('combobox')).toBeFocused();
      await page.keyboard.type('Workspace: Empty');
      await expect(palette.getByRole('option')).toHaveCount(1);
      await burst(page, 'Enter', 'qqp');
      await expect(rows(page).nth(2)).toHaveAttribute('aria-current', 'true');
      expect((await focusNow(page)).inTerminal).toBe(false);
      expect(await firstReceived('back-p')).not.toContain('qq');

      // A slot key over the open palette closes it for good: Enter behind the key runs nothing.
      await page.keyboard.press(paletteChord);
      await expect(palette.getByRole('combobox')).toBeFocused();
      await page.keyboard.type('Archive');
      await expect(palette.getByRole('option').first()).toContainText('Archive workspace');
      await burst(page, 3, 'Enter');
      await expect(rows(page).nth(2)).toHaveAttribute('aria-current', 'true');
      await expect(palette).toBeHidden();
      await page.waitForTimeout(300);
      await expect(rows(page)).toHaveCount(4);
      expect((await focusNow(page)).element).toBe('body');

      await rm(
        join(launched.userDataDir, 'workspaces', projects[0]!.name, made.get('Gone')!.branch),
        { recursive: true },
      );
      await app.evaluate(({ app: electron, BrowserWindow }) => {
        electron.emit('browser-window-focus', {}, BrowserWindow.getAllWindows()[0]);
      });
      await expect(rowOf(page, 'Gone')).toContainText('missing');
      await toFirst();
      await burst(page, 4, 'qqc');
      await expect(rows(page).nth(3)).toHaveAttribute('aria-current', 'true');
      expect((await focusNow(page)).inTerminal).toBe(false);
      expect(await firstReceived('back-c')).not.toContain('qq');
    },
  );
});

test('an empty slot changes nothing and the shell never sees the key', async () => {
  await withSlots(
    {
      projects: 1,
      workspaces: [
        [0, 'First'],
        [0, 'Second'],
        [0, 'Third'],
      ],
    },
    async ({ page, made }) => {
      await startSession(page, 'First', 'Terminal');
      const session = await sessionIn(page, made.get('First')!);
      // The probe: bash opens a numeric argument for Escape 9, and says so in its prompt.
      await page.evaluate((id) => {
        window.disnodo.terminal.input(id, '\u001b9');
      }, session.id);
      await waitForTerminal(page, /\(arg: 9\)/);
      await page.evaluate((id) => {
        window.disnodo.terminal.input(id, '\u0007');
      }, session.id);
      await expect.poll(() => terminalText(page)).not.toContain('(arg');

      const selected = await selectedTitle(page);
      await page.locator('[data-testid="terminal"]:visible textarea').focus();
      await page.keyboard.press(slotChord(9));
      await page.keyboard.press(slotChord(4));
      await page.waitForTimeout(300);
      expect(await selectedTitle(page)).toBe(selected);
      expect(await terminalText(page)).not.toContain('(arg');
      await page.keyboard.type('still-here');
      await waitForTerminal(page, /\$ still-here/);
    },
  );
});

test('the key for the workspace on screen leaves its open recipe editor alone', async () => {
  const repo = await createRepo({ recipe: { run: 'true' } });
  let launched: LaunchedApp | undefined;
  try {
    launched = await launchApp(testShellEnv);
    const { window: page } = launched;
    const project = await addProject(launched, repo.root);
    await approveRecipe(page, project);
    await createWorkspace(page, project, 'Only');
    await runFromPalette(page, 'Edit recipe', /Edit recipe/);
    const save = page.getByRole('button', { name: 'Save', exact: true });
    await expect(save).toBeVisible();

    await page.keyboard.press(slotChord(1));
    await page.waitForTimeout(300);
    await expect(save).toBeVisible();
  } finally {
    try {
      await launched?.close();
    } finally {
      await repo.remove();
    }
  }
});

test('archiving the row in slot 2 renumbers the rows after it, and Alt 2 reaches the next one', async () => {
  await withSlots({ projects: 2, workspaces: interleaved }, async ({ page, made }) => {
    const titles = await rowTitles(page);
    await tree(page).getByRole('button', { name: 'Archive A2', exact: true }).click();
    await expect(rows(page)).toHaveCount(9);
    const after = titles.filter((title) => title !== made.get('A2')?.displayPath);
    expect(await rowTitles(page)).toEqual(after);
    for (const [index, row] of (await rows(page).all()).entries())
      await expect(row).toHaveAttribute('data-slot', String(index + 1));
    await page.keyboard.press(slotChord(2));
    await expect(rows(page).nth(1)).toHaveAttribute('aria-current', 'true');
    expect(await selectedTitle(page)).toBe(made.get('A3')?.displayPath);
    await page.keyboard.press(slotChord(9));
    expect(await selectedTitle(page)).toBe(made.get('B5')?.displayPath);
  });
});
