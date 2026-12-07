import { expect, test, type Page } from '@playwright/test';
import { asking, mac, say, sessionsIn, withWorld } from './docket-world';
import { burst, peekKey } from './keys';
import { previewVisible, waitForPreview } from './preview-helpers';
import { listSessions, rowOf, startSession } from './sidebar-helpers';
import { viteCommand } from './workspace';

const peekChord = mac ? 'Meta+Shift+k' : 'Control+Shift+k';
const closeTerminalChord = mac ? 'Meta+w' : 'Control+Shift+w';

const frame = (page: Page) => page.getByRole('complementary', { name: /^Peek at / });
const peeked = (page: Page) => page.locator('[data-peek="terminal"] [data-testid="terminal"]');
const own = (page: Page) =>
  page.locator('div:not([data-peek]) > div > [data-testid="terminal"]:visible');
const textOf = async (terminal: ReturnType<typeof own>) =>
  ((await terminal.locator('.xterm-rows').textContent()) ?? '').replaceAll(' ', ' ');

/** Where the keyboard is, and which terminals draw a caret. */
const keyboard = (page: Page) =>
  page.evaluate(() => {
    const active = document.activeElement;
    const inTerminal = Boolean(active?.closest('[data-testid="terminal"]'));
    const inPeek = Boolean(active?.closest('[data-peek="terminal"]'));
    const carets = [...document.querySelectorAll('.xterm-cursor-bar')]
      .filter((cell) => cell.checkVisibility())
      .map((cell) => (cell.closest('[data-peek]') ? 'peek' : 'own'));
    return { at: !inTerminal ? 'elsewhere' : inPeek ? 'peek' : 'own', carets };
  });

test('keys behind the peek chord reach the request it shows, keys behind Escape reach the terminal that was left, and that terminal never changes', async () => {
  test.setTimeout(120_000);
  await withWorld(
    {
      repos: [{ app: true, recipe: { run: viteCommand() } }],
      approved: [0],
      workspaces: [
        [0, 'Mine'],
        [0, 'Other'],
      ],
    },
    async (world) => {
      const { app, page } = world;
      await startSession(page, 'Other', 'Claude Code');
      const [other] = await sessionsIn(world, 'Other');
      await startSession(page, 'Mine', 'Terminal');
      const [mine] = await sessionsIn(world, 'Mine');
      await waitForPreview(page);
      await say(page, other!.id, `ask permission ${asking}`);
      await expect(rowOf(page, 'Other')).toHaveAttribute('data-needs', 'blocked');
      await page.keyboard.type('echo draft-');
      await expect.poll(() => textOf(own(page))).toContain('echo draft-');

      const sizeOf = async (id: string) =>
        (await listSessions(page)).find((session) => session.id === id)?.size;
      const ownBox = await own(page).boundingBox();
      const ownSize = await sizeOf(mine!.id);
      expect(await previewVisible(app)).toBe(true);

      // The first letter answers the agent. The second stays in its line and is read back below.
      await burst(page, peekKey, 'zq');
      await expect(frame(page)).toHaveAccessibleName('Peek at Other');
      await expect.poll(() => textOf(peeked(page))).toContain('answered z');
      expect(await textOf(own(page))).toMatch(/echo draft-\s*$/);
      expect(await keyboard(page)).toEqual({ at: 'peek', carets: ['peek'] });
      await expect(rowOf(page, 'Other')).toHaveAttribute('data-needs', 'none');

      // The developer's own terminal is where and as large as it was, and the page is not drawn over the peek.
      expect(await own(page).boundingBox()).toEqual(ownBox);
      expect(await sizeOf(mine!.id)).toEqual(ownSize);
      expect(await previewVisible(app)).toBe(false);
      // The peeked terminal fills the frame below its header. A terminal that lost the frame
      // would be fitted to some other box, and its program resized to it.
      const frameBox = (await frame(page).boundingBox())!;
      const peekBox = (await peeked(page).boundingBox())!;
      expect(peekBox.width).toBeGreaterThan(300);
      expect(peekBox.x).toBeGreaterThanOrEqual(frameBox.x);
      expect(peekBox.x + peekBox.width).toBeLessThanOrEqual(frameBox.x + frameBox.width);
      expect(peekBox.y + peekBox.height).toBeLessThanOrEqual(frameBox.y + frameBox.height);

      await burst(page, 'Escape', 'ww');
      await expect(frame(page)).toHaveCount(0);
      await expect.poll(() => textOf(own(page))).toMatch(/echo draft-ww\s*$/);
      expect(await keyboard(page)).toEqual({ at: 'own', carets: ['own'] });
      await expect.poll(() => previewVisible(app)).toBe(true);

      // What the agent holds after the answer: `q`, and no letter typed behind Escape.
      await say(page, other!.id, '');
      await say(page, other!.id, `ask permission ${asking}`);
      await expect(rowOf(page, 'Other')).toHaveAttribute('data-needs', 'blocked');
      await page.keyboard.press(peekChord);
      await expect.poll(() => textOf(peeked(page))).toMatch(/> ok q\s*>/);

      // With the keyboard in the peek, the key that closes a terminal closes the peek.
      const before = (await listSessions(page)).map(({ id, status }) => [id, status.kind]);
      await page.keyboard.press(closeTerminalChord);
      await expect(frame(page)).toHaveCount(0);
      expect(await keyboard(page)).toEqual({ at: 'own', carets: ['own'] });
      expect((await listSessions(page)).map(({ id, status }) => [id, status.kind])).toEqual(before);
      await expect(rowOf(page, 'Other')).toHaveAttribute('data-needs', 'blocked');
    },
  );
});
