import { rm } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { burst, chords, slotChord } from './keys';
import { rowOf, startSession, terminalText, tree, waitForTerminal, workspaceRows } from './ui';
import { createWorkspace, launchWorkspace } from './workspace';

const rows = (page: Page) => tree(page).locator(`${workspaceRows}:not([data-archived])`);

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

// A fast typist's keys after a switch would otherwise run in the worktree that was left.
test('keys typed straight after a jump never reach the terminal that was left', async () => {
  const launched = await launchWorkspace({}, { session: false });
  try {
    const { app, window: page, project } = launched;
    for (const name of ['Second', 'Empty']) await createWorkspace(page, project, name);
    const gone = await createWorkspace(page, project, 'Gone');
    await expect(rows(page)).toHaveCount(4);
    await startSession(page, 'Fixture work', 'Terminal');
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
    await page.keyboard.press(chords.palette);
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    await expect(palette.getByRole('combobox')).toBeFocused();
    await page.keyboard.type('Workspace: Empty');
    await expect(palette.getByRole('option')).toHaveCount(1);
    await burst(page, 'Enter', 'qqp');
    await expect(rows(page).nth(2)).toHaveAttribute('aria-current', 'true');
    expect((await focusNow(page)).inTerminal).toBe(false);
    expect(await firstReceived('back-p')).not.toContain('qq');

    // A slot key over the open palette closes it for good: Enter behind the key runs nothing.
    await page.keyboard.press(chords.palette);
    await expect(palette.getByRole('combobox')).toBeFocused();
    await page.keyboard.type('Archive');
    await expect(palette.getByRole('option').first()).toContainText('Archive workspace');
    await burst(page, 3, 'Enter');
    await expect(rows(page).nth(2)).toHaveAttribute('aria-current', 'true');
    await expect(palette).toBeHidden();
    await page.waitForTimeout(300);
    await expect(rows(page)).toHaveCount(4);
    expect((await focusNow(page)).element).toBe('body');

    await rm(gone.path, { recursive: true });
    await app.evaluate(({ app: electron, BrowserWindow }) => {
      electron.emit('browser-window-focus', {}, BrowserWindow.getAllWindows()[0]);
    });
    await expect(rowOf(page, 'Gone')).toContainText('missing');
    await toFirst();
    await burst(page, 4, 'qqc');
    await expect(rows(page).nth(3)).toHaveAttribute('aria-current', 'true');
    expect((await focusNow(page)).inTerminal).toBe(false);
    expect(await firstReceived('back-c')).not.toContain('qq');
  } finally {
    await launched.close();
  }
});
