import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { capture, useColorScheme } from './capture';
import { measureContrast } from './contrast';
import {
  approval,
  asking,
  backButton,
  backChord,
  boxOf,
  claim,
  docketButton,
  focusNow,
  header,
  keyboardInTerminal,
  landed,
  mac,
  newWorkspaceChord,
  offered,
  nextChord,
  report,
  result,
  say,
  sessionsIn,
  terminalBox,
  untilPaletteClosed,
  visibleTerminal,
  withWorld,
  encode,
  type Plan,
} from './docket-world';
import { slotChord } from './keys';
import { quitApp } from './quit-helpers';
import {
  chooseLook,
  inAppearance,
  painted,
  paletteChord,
  reading,
  rowOf,
  runFromPalette,
  startSession,
  tree,
} from './sidebar-helpers';
import { terminalText, typeInTerminal, waitForTerminal } from './terminal-helpers';

// M2 step 4 in the real window: the docket counts what waits, Next pulls the
// next request in a stated order, and Back returns to the exact place.

test('the docket counts blocked and ready requests, never a claim, and keeps the terminal and header where they are, in both looks and appearances', async () => {
  test.setTimeout(180_000);
  const long = 'Payments gateway migration';
  const plan: Plan = {
    workspaces: [
      [0, long],
      [0, 'Bravo'],
      [0, 'Charlie'],
      [0, 'Delta'],
    ],
  };
  await withWorld(plan, async (world) => {
    const { app, page } = world;
    await startSession(page, 'Bravo', 'Claude Code');
    await startSession(page, 'Charlie', 'Claude Code');
    await startSession(page, 'Delta', 'Claude Code');
    await claim(world, long);
    await expect(docketButton(page)).toHaveCount(0);
    await expect(backButton(page)).toHaveCount(0);

    const terminalBefore = await terminalBox(page);
    const headerBefore = await boxOf(header(page));
    await report(world, 'Bravo', approval('Run pnpm add stripe'), 'blocked');
    // The docket is the first thing in the header to appear, and it moves nothing else.
    await expect(docketButton(page)).toHaveAccessibleName('Next request: 1 waiting');
    expect(await terminalBox(page)).toEqual(terminalBefore);
    expect(await boxOf(header(page))).toEqual(headerBefore);
    await report(world, 'Charlie', approval('Run rm -rf build'), 'blocked');
    await report(world, 'Delta', result, 'ready');

    const docket = docketButton(page);
    await expect(docket).toHaveAccessibleName('Next request: 2 waiting, 1 ready');
    await expect(docket).toContainText('2 waiting');
    await expect(docket).toContainText('1 ready');
    await expect(docket).not.toContainText('claim');
    await expect(docket).toHaveAttribute('title', /^Next request: 2 waiting, 1 ready \(.+\)$/);
    expect(await terminalBox(page)).toEqual(terminalBefore);
    expect(await boxOf(header(page))).toEqual(headerBefore);
    // The claim stays out of the count in the sidebar's own words too.
    await expect(rowOf(page, long)).toHaveAttribute('data-needs', 'claim');

    // Back appears once Next has moved the window.
    await page.keyboard.press(slotChord(1));
    await expect.poll(() => landed(page)).toBe(long);
    const docketAtHome = await boxOf(docket);
    await page.keyboard.press(nextChord);
    await expect.poll(() => landed(page)).toBe('Bravo');
    await expect(backButton(page)).toHaveAccessibleName(`Back to ${long}`);
    // A second press in the same spot is Next again, never Back.
    expect(await boxOf(docket)).toEqual(docketAtHome);

    const captureDir = process.env['DISNODO_CAPTURE_DIR'];
    if (captureDir) await mkdir(captureDir, { recursive: true });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const readHeader = async (where: string) => {
      for (const hovered of [false, true]) {
        if (hovered) await docket.hover();
        else await page.mouse.move(700, 500);
        await painted(page);
        const measured = (await measureContrast(page)).filter(({ what }) =>
          what.startsWith('header'),
        );
        expect(
          measured.filter(({ ratio, need }) => ratio < need),
          `${where}, hovered ${String(hovered)}`,
        ).toEqual([]);
        const samples = measured.map(({ sample }) => sample);
        for (const sample of ['2', 'waiting', '1', 'ready', 'attention', 'need-ready'])
          expect(samples, where).toContain(sample);
        expect(samples, where).toContain(long.slice(0, 40));
      }
    };
    for (const look of ['Graphite', 'Timetable'] as const) {
      if (look === 'Timetable') await chooseLook(page, 'Timetable');
      for (const theme of ['light', 'dark'] as const) {
        await useColorScheme(app, page, theme);
        await inAppearance(page, theme);
        await expect(docket).toHaveAccessibleName('Next request: 2 waiting, 1 ready');
        // 2 waiting and 1 ready, though Bravo is the one on screen: seeing resolves nothing.
        await readHeader(`${look}, ${theme}`);
        if (captureDir) {
          await page.mouse.move(700, 500);
          await painted(page);
          await capture(app, page, join(captureDir, `docket-${look.toLowerCase()}-${theme}.png`));
        }
      }
    }

    // At the narrowest the pane gets, the words give way and nothing overflows.
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setContentSize(760, 700);
    });
    await expect
      .poll(async () => (await boxOf(page.getByRole('region', { name: 'Terminal' })))?.width)
      .toBeLessThan(300);
    for (const look of ['Timetable', 'Graphite'] as const) {
      if (look === 'Graphite') await chooseLook(page, 'Graphite');
      const fits = await header(page).evaluate((element) => {
        const right = element.getBoundingClientRect().right;
        return {
          overflow: element.scrollWidth - element.clientWidth,
          beyond: [...element.children].filter(
            (child) => child.getBoundingClientRect().right > right + 0.5,
          ).length,
        };
      });
      expect(fits, look).toEqual({ overflow: 0, beyond: 0 });
      if (captureDir) {
        await painted(page);
        await capture(app, page, join(captureDir, `docket-narrow-${look.toLowerCase()}.png`));
      }
      await expect(docket.locator('[class*="word"]').first()).toBeHidden();
      await expect(docket).toHaveAccessibleName('Next request: 2 waiting, 1 ready');
      await expect(backButton(page)).toHaveAccessibleName(`Back to ${long}`);
      await expect(backButton(page).locator('[class*="backName"]')).toBeHidden();
    }
  });
});

test('Next visits blocked requests by arrival, then ready ones, then the claim, then wraps, and resolves none of them', async () => {
  test.setTimeout(180_000);
  // Foxtrot has no request, so the claim in Alpha is not on screen when the walk starts.
  const names = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot'] as const;
  await withWorld({ workspaces: names.map((name) => [0, name] as const) }, async (world) => {
    const { page } = world;
    for (const name of ['Bravo', 'Charlie', 'Delta', 'Echo'])
      await startSession(page, name, 'Claude Code');
    await claim(world, 'Alpha');

    // Each arrives before the next is sent, and against the sidebar's order.
    await report(world, 'Echo', result, 'ready');
    await report(world, 'Charlie', approval('Run pnpm add stripe'), 'blocked');
    await report(world, 'Delta', result, 'ready');
    await report(world, 'Bravo', approval('Run rm -rf build'), 'blocked');
    await expect(docketButton(page)).toHaveAccessibleName('Next request: 2 waiting, 2 ready');

    // Timetable's plate: the blocked request that arrived first, not the first row that is blocked.
    for (const look of ['Graphite', 'Timetable'] as const) {
      if (look === 'Timetable') await chooseLook(page, 'Timetable');
      await expect(page.locator('[data-head]')).toHaveCount(1);
      await expect(rowOf(page, 'Charlie').locator('[data-head]')).toHaveCount(1);
      if (look === 'Timetable') {
        const plate = await rowOf(page, 'Charlie')
          .locator('[data-head]')
          .evaluate((word) => getComputedStyle(word).backgroundColor);
        expect(plate).not.toBe('rgba(0, 0, 0, 0)');
      }
    }
    await chooseLook(page, 'Graphite');

    await page.keyboard.press(slotChord(6));
    await expect.poll(() => landed(page)).toBe('Foxtrot');
    const visited: (string | null)[] = [];
    for (let step = 0; step < 6; step++) {
      await page.keyboard.press(nextChord);
      const before = visited.at(-1);
      // The window has to have moved, or the same name would pass for a Next that did nothing.
      await expect.poll(() => landed(page)).not.toBe(before ?? 'Foxtrot');
      visited.push(await landed(page));
    }
    // The claim comes last, and the sixth press wraps to the first again.
    expect(visited).toEqual(['Charlie', 'Bravo', 'Echo', 'Delta', 'Alpha', 'Charlie']);
    await page.keyboard.press(backChord);
    await expect.poll(() => landed(page)).toBe('Foxtrot');

    for (const [name, level] of [
      ['Alpha', 'claim'],
      ['Bravo', 'blocked'],
      ['Charlie', 'blocked'],
      ['Delta', 'ready'],
      ['Echo', 'ready'],
    ] as const)
      await expect(rowOf(page, name), name).toHaveAttribute('data-needs', level);
    await expect(docketButton(page)).toHaveAccessibleName('Next request: 2 waiting, 2 ready');
    expect(await reading(rowOf(page, 'Charlie'), 'Charlie')).toContain('approve');
  });
});

test('approving takes the Next key and one key in the prompt, and the prompt is on screen before that key', async () => {
  test.setTimeout(120_000);
  await withWorld(
    {
      workspaces: [
        [0, 'Alpha'],
        [0, 'Bravo'],
      ],
    },
    async (world) => {
      const { page } = world;
      await startSession(page, 'Bravo', 'Claude Code');
      await startSession(page, 'Alpha', 'Claude Code');
      const [bravo] = await sessionsIn(world, 'Bravo');
      await say(page, bravo!.id, `ask permission ${asking}`);
      await expect(rowOf(page, 'Bravo')).toHaveAttribute('data-needs', 'blocked');
      await expect(docketButton(page)).toHaveAccessibleName('Next request: 1 waiting');
      await expect.poll(() => landed(page)).toBe('Alpha');

      await page.keyboard.press(nextChord);
      await expect.poll(() => landed(page)).toBe('Bravo');
      // What is on screen is the requesting session, showing what it asks, and nothing is resolved.
      await waitForTerminal(page, new RegExp(`${asking} \\(any key\\)`));
      await expect.poll(() => focusNow(page)).toEqual(keyboardInTerminal);
      expect(await reading(rowOf(page, 'Bravo'), 'Bravo')).toContain(`approve ${asking}`);
      await expect(docketButton(page)).toHaveAccessibleName('Next request: 1 waiting');
      await expect(docketButton(page)).toContainText('1 waiting');

      await page.keyboard.press('y');
      await expect(docketButton(page)).toHaveCount(0);
      await waitForTerminal(page, /answered y/);
      await expect(rowOf(page, 'Bravo')).toHaveAttribute('data-needs', 'none');
    },
  );
});

test('Back puts the caret and the draft where they were, after the window has been elsewhere while reports arrived', async () => {
  test.setTimeout(180_000);
  await withWorld(
    {
      workspaces: [
        [0, 'Alpha'],
        [0, 'Bravo'],
        [0, 'Charlie'],
      ],
    },
    async (world) => {
      const { page } = world;
      await startSession(page, 'Bravo', 'Claude Code');
      await startSession(page, 'Charlie', 'Claude Code');
      await startSession(page, 'Alpha', 'Terminal');
      const [bravo] = await sessionsIn(world, 'Bravo');
      const [charlie] = await sessionsIn(world, 'Charlie');
      await say(page, bravo!.id, `ask permission ${asking}`);
      await expect(rowOf(page, 'Bravo')).toHaveAttribute('data-needs', 'blocked');

      await visibleTerminal(page).locator('textarea').focus();
      await page.keyboard.type('echo held');
      await page.keyboard.press('ArrowLeft');
      await waitForTerminal(page, /echo held/);

      await page.keyboard.press(nextChord);
      await expect.poll(() => landed(page)).toBe('Bravo');
      await expect.poll(() => focusNow(page)).toEqual(keyboardInTerminal);
      const typing = await page.evaluateHandle(() => document.activeElement);

      // Eight reports arrive in Charlie while the developer is in Bravo.
      for (const line of [
        'state=working',
        'state=blocked:kind=question:msg=' + encode('One?'),
        'state=working',
        'state=blocked:kind=question:msg=' + encode('Two?'),
        'state=working',
        'state=blocked:kind=question:msg=' + encode('Three?'),
        'state=working',
        'state=blocked:kind=question:msg=' + encode('Four?'),
      ]) {
        await say(page, charlie!.id, line);
        await page.waitForTimeout(60);
      }
      await expect(rowOf(page, 'Charlie')).toHaveAttribute('data-needs', 'blocked');
      await expect(docketButton(page)).toHaveAccessibleName('Next request: 2 waiting');
      // The count moved and the keyboard did not.
      expect(await typing.evaluate((element) => element === document.activeElement)).toBe(true);
      expect(await focusNow(page)).toEqual(keyboardInTerminal);

      await page.keyboard.press(backChord);
      await expect.poll(() => landed(page)).toBe('Alpha');
      await expect.poll(() => focusNow(page)).toEqual(keyboardInTerminal);
      await page.keyboard.type('X');
      await page.keyboard.press('Enter');
      await waitForTerminal(page, /echo helXd\s*helXd/);
    },
  );
});

test('Back shows again the session that was shown, not the one Next landed on', async () => {
  test.setTimeout(120_000);
  await withWorld({ workspaces: [[0, 'Alpha']] }, async (world) => {
    const { page } = world;
    await startSession(page, 'Alpha', 'Claude Code');
    await typeInTerminal(page, 'mark-one');
    await runFromPalette(page, 'New Claude Code session', /Claude Code/);
    await expect(
      page.getByRole('list', { name: 'Alpha sessions' }).getByRole('listitem'),
    ).toHaveCount(2);
    await waitForTerminal(page, /status protocol supported/);
    await typeInTerminal(page, 'mark-two');
    await waitForTerminal(page, /ok mark-two/);

    const list = page.getByRole('list', { name: 'Alpha sessions' });
    const shown = () =>
      list
        .getByRole('listitem')
        .evaluateAll((items) => items.findIndex((item) => item.querySelector('[aria-current]')));
    await expect(list.getByRole('listitem')).toHaveCount(2);
    expect(await shown()).toBe(1);

    const [first] = await sessionsIn(world, 'Alpha');
    await say(page, first!.id, `ask permission ${asking}`);
    await expect(rowOf(page, 'Alpha')).toHaveAttribute('data-needs', 'blocked');
    // The request is in the other session of the workspace on screen, so Next has somewhere to go.
    expect(await shown()).toBe(1);

    await page.keyboard.press(nextChord);
    await expect.poll(shown).toBe(0);
    await waitForTerminal(page, new RegExp(asking));
    await expect(backButton(page)).toHaveAccessibleName('Back to Alpha');

    await page.keyboard.press(backChord);
    await expect.poll(shown).toBe(1);
    await expect.poll(() => focusNow(page)).toEqual(keyboardInTerminal);
    expect(await terminalText(page)).toContain('mark-two');
    expect(await terminalText(page)).not.toContain('mark-one');
    await expect(backButton(page)).toHaveCount(0);
  });
});

test('Back is offered only while it has somewhere to go, from the keys, the button and the palette, and the new-workspace form can be home', async () => {
  test.setTimeout(180_000);
  await withWorld(
    {
      workspaces: [
        [0, 'Alpha'],
        [0, 'Bravo'],
      ],
    },
    async (world) => {
      const { page } = world;
      await startSession(page, 'Bravo', 'Claude Code');
      await startSession(page, 'Alpha', 'Terminal');
      const [bravo] = await sessionsIn(world, 'Bravo');
      await say(page, bravo!.id, `ask permission ${asking}`);
      await expect(rowOf(page, 'Bravo')).toHaveAttribute('data-needs', 'blocked');

      const palette = page.getByRole('dialog', { name: 'Command palette' });
      // Before Next: the docket is there, Back is not, in the window and in the palette.
      await expect(backButton(page)).toHaveCount(0);
      expect(await offered(page, 'Next request')).toHaveLength(1);
      expect(await offered(page, 'Back to')).toEqual([]);

      await page.keyboard.press(nextChord);
      await expect.poll(() => landed(page)).toBe('Bravo');
      await expect(backButton(page)).toHaveAccessibleName('Back to Alpha');
      await expect(backButton(page)).toContainText('Alpha');
      await expect(backButton(page)).toHaveAttribute('title', /^Back to Alpha \(.+\)$/);
      expect(await offered(page, 'Back to')).toEqual([expect.stringContaining('Back to Alpha')]);

      // After Back, it is gone again.
      await untilPaletteClosed(page, () => runFromPalette(page, 'Back to Alpha', /Back to Alpha/));
      await expect.poll(() => landed(page)).toBe('Alpha');
      await expect(backButton(page)).toHaveCount(0);

      // The key works while the palette is open, and closes it, as a slot key does.
      await page.keyboard.press(paletteChord);
      await expect(palette).toBeVisible();
      await untilPaletteClosed(page, async () => {
        await page.keyboard.press(nextChord);
        await expect(palette).toBeHidden();
      });
      await expect.poll(() => landed(page)).toBe('Bravo');
      await expect(backButton(page)).toHaveCount(1);

      // Returning home by a slot key is the same place, so Back goes, and stays gone when the user leaves.
      await page.keyboard.press(slotChord(1));
      await expect.poll(() => landed(page)).toBe('Alpha');
      await expect(backButton(page)).toHaveCount(0);
      await page.keyboard.press(slotChord(2));
      await expect.poll(() => landed(page)).toBe('Bravo');
      await expect(backButton(page)).toHaveCount(0);
      expect(await offered(page, 'Back to')).toEqual([]);

      // The form for a new workspace is a place too, and Back names it.
      await page.keyboard.press(newWorkspaceChord);
      await expect(tree(page).locator('[data-draft]')).toBeVisible();
      await page.keyboard.press(nextChord);
      await expect.poll(() => landed(page)).toBe('Bravo');
      await expect(tree(page).locator('[data-draft]')).toHaveCount(0);
      await expect(backButton(page)).toHaveAccessibleName('Back to New workspace');
      await page.keyboard.press(backChord);
      await expect(tree(page).locator('[data-draft]')).toBeVisible();
      await expect(backButton(page)).toHaveCount(0);
    },
  );
});

test('pressing the docket or Back leaves the keyboard in the terminal, and so does a docket that goes away holding focus', async () => {
  test.setTimeout(120_000);
  await withWorld(
    {
      workspaces: [
        [0, 'Alpha'],
        [0, 'Bravo'],
      ],
    },
    async (world) => {
      const { page } = world;
      await startSession(page, 'Bravo', 'Claude Code');
      await startSession(page, 'Alpha', 'Claude Code');
      const [bravo] = await sessionsIn(world, 'Bravo');
      await say(page, bravo!.id, `ask permission ${asking}`);
      await expect(rowOf(page, 'Bravo')).toHaveAttribute('data-needs', 'blocked');

      await docketButton(page).click();
      await expect.poll(() => landed(page)).toBe('Bravo');
      await expect.poll(() => focusNow(page)).toEqual(keyboardInTerminal);
      await waitForTerminal(page, new RegExp(asking));

      await backButton(page).click();
      await expect.poll(() => landed(page)).toBe('Alpha');
      await expect.poll(() => focusNow(page)).toEqual(keyboardInTerminal);
      await expect(backButton(page)).toHaveCount(0);

      // The last request is answered elsewhere while the docket holds focus.
      await docketButton(page).focus();
      await expect(docketButton(page)).toBeFocused();
      await say(page, bravo!.id, 'state=working');
      await expect(docketButton(page)).toHaveCount(0);
      await expect.poll(() => focusNow(page)).toEqual(keyboardInTerminal);
    },
  );
});

test('the terminal and the header keep their boxes when the docket and Back appear and go', async () => {
  test.setTimeout(120_000);
  await withWorld(
    {
      workspaces: [
        [0, 'Alpha'],
        [0, 'Bravo'],
      ],
    },
    async (world) => {
      const { page } = world;
      await startSession(page, 'Bravo', 'Claude Code');
      await startSession(page, 'Alpha', 'Claude Code');
      const context = header(page).locator('[data-voice="label"]');
      const fixed = async () => ({
        terminal: await terminalBox(page),
        header: await boxOf(header(page)),
        context: await boxOf(context),
        newTerminal: await boxOf(header(page).getByRole('button', { name: 'New terminal' })),
      });
      const before = await fixed();
      expect(before.header?.height).toBe(34);

      await report(world, 'Bravo', approval('Run pnpm add stripe'), 'blocked');
      await expect(docketButton(page)).toHaveCount(1);
      expect(await fixed()).toEqual(before);

      await page.keyboard.press(nextChord);
      await expect.poll(() => landed(page)).toBe('Bravo');
      await expect(backButton(page)).toHaveCount(1);
      // Bravo's header names Bravo, so only the box of the terminal and of the controls is the same.
      const during = await fixed();
      expect(during.terminal).toEqual(before.terminal);
      expect(during.header).toEqual(before.header);
      expect(during.newTerminal).toEqual(before.newTerminal);
      expect(during.context?.x).toBe(before.context?.x);

      // A count that changes behind the developer moves no control they could be about to press.
      const backDuring = await boxOf(backButton(page));
      await report(world, 'Alpha', result, 'ready');
      await expect(docketButton(page)).toHaveAccessibleName('Next request: 1 waiting, 1 ready');
      expect(await boxOf(backButton(page))).toEqual(backDuring);
      expect(await fixed()).toEqual(during);

      await page.keyboard.press(backChord);
      await expect.poll(() => landed(page)).toBe('Alpha');
      await expect(backButton(page)).toHaveCount(0);
      expect(await fixed()).toEqual(before);
    },
  );
});

test('arrival survives a relaunch, and Next visits the results in the order they arrived', async () => {
  test.setTimeout(180_000);
  await withWorld(
    {
      workspaces: [
        [0, 'Alpha'],
        [0, 'Bravo'],
        [0, 'Charlie'],
      ],
    },
    async (world) => {
      const { page } = world;
      await startSession(page, 'Alpha', 'Claude Code');
      await startSession(page, 'Charlie', 'Claude Code');
      // Charlie's result arrives first, though Alpha comes first in the sidebar.
      await report(world, 'Charlie', result, 'ready');
      await report(world, 'Alpha', result, 'ready');
      await expect(docketButton(page)).toHaveAccessibleName('Next request: 2 ready');
      await quitApp(world);

      const run = await world.relaunch();
      const again = run.window;
      await expect(rowOf(again, 'Alpha')).toHaveAttribute('data-needs', 'ready');
      await expect(rowOf(again, 'Charlie')).toHaveAttribute('data-needs', 'ready');
      await again.keyboard.press(slotChord(2));
      await expect.poll(() => landed(again)).toBe('Bravo');
      await expect(docketButton(again)).toHaveAccessibleName('Next request: 2 ready');

      await again.keyboard.press(nextChord);
      await expect.poll(() => landed(again)).toBe('Charlie');
      await again.keyboard.press(nextChord);
      await expect.poll(() => landed(again)).toBe('Alpha');
    },
  );
});

test('a service that failed is a ready request, and Next shows its output and opens the run pane', async () => {
  test.setTimeout(120_000);
  const plan: Plan = {
    repos: [undefined, { recipe: { run: 'echo service-failed-line; exit 3' } }],
    approved: [1],
    workspaces: [
      [0, 'Plain'],
      [1, 'Serving'],
    ],
  };
  await withWorld(plan, async (world) => {
    const { page } = world;
    await startSession(page, 'Plain', 'Terminal');
    await expect(docketButton(page)).toHaveAccessibleName('Next request: 1 ready', {
      timeout: 30_000,
    });
    await expect(rowOf(page, 'Serving')).toHaveAttribute('data-needs', 'ready');

    await page.keyboard.press(mac ? 'Meta+Backslash' : 'Control+Shift+Backslash');
    await expect(page.getByRole('button', { name: 'Show run pane' })).toBeVisible();

    await docketButton(page).click();
    await expect.poll(() => landed(page)).toBe('Serving');
    // Serving has no terminal to take the keyboard, so it stays on the button and not on the page.
    await expect(docketButton(page)).toBeFocused();
    await expect(page.getByRole('button', { name: 'Show run pane' })).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Run' }).getByRole('log')).toContainText(
      'service-failed-line',
    );
    await expect(backButton(page)).toHaveAccessibleName('Back to Plain');
    // Seeing the failure closes nothing.
    await expect(rowOf(page, 'Serving')).toHaveAttribute('data-needs', 'ready');
  });
});
