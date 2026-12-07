import { expect, test, type Page } from '@playwright/test';
import { useColorScheme } from './capture';
import { measureContrast, type Measurement } from './contrast';
import {
  approval,
  asking,
  backChord,
  claim,
  docketButton,
  encode,
  focusNow,
  keyboardInTerminal,
  landed,
  laterChord,
  nextChord,
  offered,
  report,
  result,
  say,
  sessionsIn,
  visibleTerminal,
  withWorld,
  type World,
} from './docket-world';
import { slotChord } from './keys';
import { quitApp } from './quit-helpers';
import {
  chooseLook,
  inAppearance,
  painted,
  reading,
  rowBoxes,
  rowOf,
  startSession,
} from './sidebar-helpers';
import { waitForTerminal } from './terminal-helpers';

// M2 step 4, Later, in the real window: it puts off the requests on screen
// without closing them, and a new report from the program ends the deferral.

const rm = 'Run rm -rf build';
/** In the order that switches the look each time, from Graphite. */
const looks = ['Timetable', 'Graphite'] as const;
const deferredKeys = (page: Page) =>
  page.evaluate(() => sessionStorage.getItem('disnodo:deferred'));

/** Two blocked requests, Alpha's the older, with the window left on Charlie, who has none. */
async function twoBlocked(world: World): Promise<void> {
  const { page } = world;
  for (const name of ['Alpha', 'Bravo', 'Charlie']) await startSession(page, name, 'Claude Code');
  const [alpha] = await sessionsIn(world, 'Alpha');
  const [bravo] = await sessionsIn(world, 'Bravo');
  await say(page, alpha!.id, `ask permission ${asking}`);
  await expect(rowOf(page, 'Alpha')).toHaveAttribute('data-needs', 'blocked');
  await say(page, bravo!.id, `ask permission ${rm}`);
  await expect(rowOf(page, 'Bravo')).toHaveAttribute('data-needs', 'blocked');
  await expect.poll(() => landed(page)).toBe('Charlie');
}

const alphaBravoCharlie = {
  workspaces: [
    [0, 'Alpha'],
    [0, 'Bravo'],
    [0, 'Charlie'],
  ],
} as const;

test('Later prints later in the row, counts the request apart, and Next leaves it until nothing else is open', async () => {
  test.setTimeout(180_000);
  await withWorld(alphaBravoCharlie, async (world) => {
    const { page } = world;
    await twoBlocked(world);
    await expect(docketButton(page)).toHaveAccessibleName('Next request: 2 waiting');

    // Next goes to the older request, and Later puts it off where it is.
    await page.keyboard.press(nextChord);
    await expect.poll(() => landed(page)).toBe('Alpha');
    await page.keyboard.press(laterChord);
    await expect(rowOf(page, 'Alpha')).toHaveAttribute('data-needs', 'later');
    // The key neither moves the window nor closes anything.
    expect(await landed(page)).toBe('Alpha');
    await expect(rowOf(page, 'Bravo')).toHaveAttribute('data-needs', 'blocked');

    for (const look of looks) {
      await chooseLook(page, look);
      expect(await reading(rowOf(page, 'Alpha'), 'Alpha'), look).toContain(
        `later approve ${asking}`,
      );
      await expect(docketButton(page), look).toHaveAccessibleName(
        'Next request: 1 waiting, 1 later',
      );
      await expect(docketButton(page), look).toContainText('1 waiting');
      await expect(docketButton(page), look).toContainText('1 later');
      await expect(rowOf(page, 'Alpha').locator('[data-level="later"]'), look).toHaveText(
        'later approve',
      );
      await expect(page.locator('[data-head]'), look).toHaveCount(1);
      await expect(rowOf(page, 'Bravo').locator('[data-head]'), look).toHaveCount(1);
    }
    await expect(rowOf(page, 'Alpha').getByRole('img', { name: 'later approve' })).toHaveCount(1);

    // From another workspace, Next goes to Bravo, and goes on staying there while Bravo is open.
    await page.keyboard.press(slotChord(3));
    await expect.poll(() => landed(page)).toBe('Charlie');
    await page.keyboard.press(nextChord);
    await expect.poll(() => landed(page)).toBe('Bravo');
    await page.keyboard.press(nextChord);
    await painted(page);
    expect(await landed(page)).toBe('Bravo');

    // Answered, Bravo leaves only the deferred request, which Next reaches now.
    await waitForTerminal(page, new RegExp(`${rm} \\(any key\\)`));
    await page.keyboard.press('y');
    await expect(rowOf(page, 'Bravo')).toHaveAttribute('data-needs', 'none');
    await expect(docketButton(page)).toHaveAccessibleName('Next request: 1 later');
    await expect(docketButton(page)).not.toContainText('waiting');
    await page.keyboard.press(nextChord);
    await expect.poll(() => landed(page)).toBe('Alpha');
    await expect(rowOf(page, 'Alpha')).toHaveAttribute('data-needs', 'later');
  });
});

test('Later again takes the request up again, and the row reads as it did', async () => {
  test.setTimeout(120_000);
  await withWorld(alphaBravoCharlie, async (world) => {
    const { page } = world;
    await twoBlocked(world);
    await page.keyboard.press(slotChord(1));
    await expect.poll(() => landed(page)).toBe('Alpha');
    const before = await reading(rowOf(page, 'Alpha'), 'Alpha');
    expect(before).toContain(`approve ${asking}`);

    await page.keyboard.press(laterChord);
    await expect(rowOf(page, 'Alpha')).toHaveAttribute('data-needs', 'later');
    await expect(docketButton(page)).toHaveAccessibleName('Next request: 1 waiting, 1 later');

    await page.keyboard.press(laterChord);
    await expect(rowOf(page, 'Alpha')).toHaveAttribute('data-needs', 'blocked');
    expect(await reading(rowOf(page, 'Alpha'), 'Alpha')).toBe(before);
    await expect(docketButton(page)).toHaveAccessibleName('Next request: 2 waiting');
    expect(await deferredKeys(page)).toBe('[]');
  });
});

test('a new report for the same record ends the deferral', async () => {
  test.setTimeout(120_000);
  await withWorld({ workspaces: [[0, 'Alpha']] }, async (world) => {
    const { page } = world;
    await startSession(page, 'Alpha', 'Claude Code');
    const [alpha] = await sessionsIn(world, 'Alpha');
    await report(world, 'Alpha', approval('First words'), 'blocked');
    await page.keyboard.press(laterChord);
    await expect(rowOf(page, 'Alpha')).toHaveAttribute('data-needs', 'later');
    await expect(docketButton(page)).toHaveAccessibleName('Next request: 1 later');

    // The program says the same again, and nothing changes.
    await say(page, alpha!.id, approval('First words'));
    await painted(page);
    await expect(rowOf(page, 'Alpha')).toHaveAttribute('data-needs', 'later');

    // It says something else, and that is a new request.
    await say(page, alpha!.id, approval('Other words'));
    await expect(rowOf(page, 'Alpha')).toHaveAttribute('data-needs', 'blocked');
    expect(await reading(rowOf(page, 'Alpha'), 'Alpha')).toContain('approve Other words');
    await expect(docketButton(page)).toHaveAccessibleName('Next request: 1 waiting');
  });
});

test('a reload of the window keeps the deferral, and a relaunch forgets it', async () => {
  test.setTimeout(180_000);
  await withWorld({ workspaces: [[0, 'Alpha']] }, async (world) => {
    const { page } = world;
    await startSession(page, 'Alpha', 'Claude Code');
    await report(world, 'Alpha', result, 'ready');
    await page.keyboard.press(laterChord);
    await expect(rowOf(page, 'Alpha')).toHaveAttribute('data-needs', 'later');

    await page.reload();
    await expect(rowOf(page, 'Alpha')).toHaveAttribute('data-needs', 'later');
    await expect(docketButton(page)).toHaveAccessibleName('Next request: 1 later');

    await quitApp(world);
    const { window: again } = await world.relaunch();
    await expect(rowOf(again, 'Alpha')).toHaveAttribute('data-needs', 'ready');
    expect(await reading(rowOf(again, 'Alpha'), 'Alpha')).not.toContain('later');
    await expect(docketButton(again)).toHaveAccessibleName('Next request: 1 ready');
  });
});

test('two requests in one session count as two, Later puts off both, and Next leaves the session after one landing', async () => {
  test.setTimeout(180_000);
  await withWorld(alphaBravoCharlie, async (world) => {
    const { page } = world;
    for (const name of ['Alpha', 'Bravo', 'Charlie']) await startSession(page, name, 'Claude Code');
    const [alpha] = await sessionsIn(world, 'Alpha');
    const ask = (id: string, text: string) =>
      `state=blocked:id=${id}:kind=permission:msg=${encode(text)}`;
    await say(page, alpha!.id, ask('one', 'Run one'));
    await expect(docketButton(page)).toHaveAccessibleName('Next request: 1 waiting');
    await say(page, alpha!.id, ask('two', 'Run two'));
    await expect(docketButton(page)).toHaveAccessibleName('Next request: 2 waiting');
    await report(world, 'Bravo', result, 'ready');
    await expect(docketButton(page)).toHaveAccessibleName('Next request: 2 waiting, 1 ready');

    // Both are shown by one landing, so the next Next is Bravo's result.
    await page.keyboard.press(nextChord);
    await expect.poll(() => landed(page)).toBe('Alpha');
    await page.keyboard.press(nextChord);
    await expect.poll(() => landed(page)).toBe('Bravo');
    await page.keyboard.press(backChord);
    await expect.poll(() => landed(page)).toBe('Charlie');

    await page.keyboard.press(slotChord(1));
    await expect.poll(() => landed(page)).toBe('Alpha');
    expect(await offered(page, 'Put off')).toEqual([
      expect.stringContaining('Put off these 2 requests'),
    ]);
    await page.keyboard.press(laterChord);
    await expect(rowOf(page, 'Alpha')).toHaveAttribute('data-needs', 'later');
    await expect(docketButton(page)).toHaveAccessibleName('Next request: 1 ready, 2 later');
    expect(await offered(page, 'Take up')).toEqual([
      expect.stringContaining('Take up these 2 requests again'),
    ]);

    await page.keyboard.press(nextChord);
    await expect.poll(() => landed(page)).toBe('Bravo');
  });
});

test('a claim can be put off, and is in no count before or after', async () => {
  test.setTimeout(120_000);
  await withWorld({ workspaces: [[0, 'Alpha']] }, async (world) => {
    const { page } = world;
    await claim(world, 'Alpha');
    await expect(docketButton(page)).toHaveCount(0);
    expect(await offered(page, 'Put off')).toEqual([
      expect.stringContaining('Put off this request'),
    ]);

    await page.keyboard.press(laterChord);
    await expect(rowOf(page, 'Alpha')).toHaveAttribute('data-needs', 'later');
    expect(await reading(rowOf(page, 'Alpha'), 'Alpha')).toContain('later claim node says');
    await expect(docketButton(page)).toHaveCount(0);

    await page.keyboard.press(laterChord);
    await expect(rowOf(page, 'Alpha')).toHaveAttribute('data-needs', 'claim');
    await expect(docketButton(page)).toHaveCount(0);
  });
});

test('with no request on screen the palette has no Later command and the key changes nothing', async () => {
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
      await startSession(page, 'Alpha', 'Terminal');
      await report(world, 'Bravo', approval(asking), 'blocked');
      await expect.poll(() => landed(page)).toBe('Alpha');

      expect(await offered(page, 'Put off')).toEqual([]);
      expect(await offered(page, 'Take up')).toEqual([]);
      await page.keyboard.press(laterChord);
      await painted(page);
      expect(await deferredKeys(page)).toBeNull();
      await expect(rowOf(page, 'Bravo')).toHaveAttribute('data-needs', 'blocked');
      await expect(docketButton(page)).toHaveAccessibleName('Next request: 1 waiting');
      expect(await landed(page)).toBe('Alpha');

      // Where the request is, the command appears and says what it will do.
      await page.keyboard.press(nextChord);
      await expect.poll(() => landed(page)).toBe('Bravo');
      expect(await offered(page, 'Put off')).toEqual([
        expect.stringContaining('Put off this request'),
      ]);
    },
  );
});

test('Later leaves the keyboard where it was, so text typed around it arrives intact', async () => {
  test.setTimeout(120_000);
  await withWorld({ workspaces: [[0, 'Alpha']] }, async (world) => {
    const { page } = world;
    await startSession(page, 'Alpha', 'Claude Code');
    await report(world, 'Alpha', approval(asking), 'blocked');
    await visibleTerminal(page).locator('textarea').focus();
    const typing = await page.evaluateHandle(() => document.activeElement);

    await page.keyboard.type('hel');
    await page.keyboard.press(laterChord);
    await expect(rowOf(page, 'Alpha')).toHaveAttribute('data-needs', 'later');
    expect(await focusNow(page)).toEqual(keyboardInTerminal);
    expect(await typing.evaluate((element) => element === document.activeElement)).toBe(true);
    await page.keyboard.type('lo');
    await page.keyboard.press('Enter');
    await waitForTerminal(page, /ok hello/);

    await page.keyboard.press(laterChord);
    await expect(rowOf(page, 'Alpha')).toHaveAttribute('data-needs', 'blocked');
    expect(await focusNow(page)).toEqual(keyboardInTerminal);
  });
});

test('a row is as tall deferred as not, and the later word and its glyph read in both looks and appearances', async () => {
  test.setTimeout(240_000);
  await withWorld(
    {
      workspaces: [
        [0, 'Alpha'],
        [0, 'Bravo'],
      ],
    },
    async (world) => {
      const { app, page } = world;
      await startSession(page, 'Bravo', 'Claude Code');
      await startSession(page, 'Alpha', 'Claude Code');
      const [alpha] = await sessionsIn(world, 'Alpha');
      await say(page, alpha!.id, approval(asking));
      await say(page, alpha!.id, `state=error:id=lint:msg=${encode('Lint failed in 3 files')}`);
      await report(world, 'Bravo', approval(rm), 'blocked');
      await expect(docketButton(page)).toHaveAccessibleName('Next request: 2 waiting, 1 ready');
      await page.keyboard.press(slotChord(2));
      await expect.poll(() => landed(page)).toBe('Bravo');

      const heights = async () => [
        ...new Set(Object.values(await rowBoxes(page)).map((box) => box.height)),
      ];
      const [height] = await heights();
      expect(await heights()).toEqual([height]);

      await page.keyboard.press(slotChord(1));
      await expect.poll(() => landed(page)).toBe('Alpha');
      await page.keyboard.press(laterChord);
      await expect(rowOf(page, 'Alpha')).toHaveAttribute('data-needs', 'later');
      await page.keyboard.press(slotChord(2));
      await expect.poll(() => landed(page)).toBe('Bravo');
      expect(await heights()).toEqual([height]);
      await expect(
        rowOf(page, 'Alpha').getByRole('img', { name: 'later approve, later error' }),
      ).toHaveCount(1);

      await page.emulateMedia({ reducedMotion: 'reduce' });
      const read = async (where: string) => {
        await page.mouse.move(700, 500);
        await painted(page);
        const found = (await measureContrast(page)).filter(
          ({ what }) => what.startsWith('aside') || what.startsWith('header'),
        );
        const below = (measure: Measurement) => measure.ratio < measure.need;
        expect(found.filter(below), where).toEqual([]);
        for (const region of ['aside', 'header']) {
          const own = found.filter(({ what }) => what.startsWith(region));
          const word = region === 'aside' ? 'later approve' : 'later';
          expect(
            own.some(({ sample, kind }) => sample === word && kind === 'text'),
            `${where}: ${region} later`,
          ).toBe(true);
          expect(
            own.some(({ sample, kind }) => sample === 'later' && kind === 'glyph'),
            `${where}: ${region} later glyph`,
          ).toBe(true);
        }
      };
      for (const look of looks) {
        await chooseLook(page, look);
        for (const theme of ['light', 'dark'] as const) {
          await useColorScheme(app, page, theme);
          await inAppearance(page, theme);
          await read(`${look}, ${theme}`);
          expect(await heights(), `${look}, ${theme}`).toEqual([height]);
        }
      }

      await page.keyboard.press(slotChord(1));
      await expect.poll(() => landed(page)).toBe('Alpha');
      await page.keyboard.press(laterChord);
      await expect(rowOf(page, 'Alpha')).toHaveAttribute('data-needs', 'blocked');
      expect(await heights()).toEqual([height]);
    },
  );
});
