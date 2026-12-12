import { expect, test, type Page } from '@playwright/test';
import type { TerminalSessionId } from '../src/shared/terminal';
import { chords } from './keys';
import { listSessions, openTerminal, rowOf, typeInTerminal, waitForTerminal } from './ui';
import { createWorkspace, launchWorkspace } from './workspace';

// Observe real playback, including bundled asset loading and decoding.
function observeAudio() {
  const played: string[] = [];
  Object.assign(window, { played });
  const play = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'play')?.value as (
    this: HTMLMediaElement,
  ) => Promise<void>;
  HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
    this.addEventListener('ended', () => played.push(this.currentSrc), { once: true });
    return play.call(this);
  };
}

const played = (page: Page) =>
  page.evaluate(() => (window as unknown as { played: string[] }).played);
const openSettings = (page: Page) =>
  page.getByRole('button', { name: 'Settings', exact: true }).click();
const closeSettings = (page: Page) => page.getByRole('button', { name: 'Close settings' }).click();
const sound = (page: Page) => page.getByRole('combobox', { name: 'Completion sound' });
const preview = (page: Page) => page.getByRole('button', { name: 'Preview completion sound' });

async function selectSound(page: Page, name: RegExp): Promise<void> {
  await sound(page).click();
  await page.getByRole('option', { name }).click();
  await expect(sound(page)).toHaveText(name);
}

const report = (page: Page, ids: TerminalSessionId[], line: string) =>
  page.evaluate(
    ([sessions, command]) => {
      for (const id of sessions) window.disnodo.terminal.input(id, command + '\r');
    },
    [ids, line] as const,
  );

test('previews original clips and plays one cue for concurrent unseen turns', async () => {
  const launched = await launchWorkspace({}, { session: 'Claude Code' });
  try {
    const { window: page, workspace, project } = launched;
    await page.evaluate(observeAudio);
    await page.context().addInitScript(observeAudio);

    await openSettings(page);
    await expect(sound(page)).toHaveText('Off');
    await expect(preview(page)).toBeDisabled();
    const clips = [
      [/Felt Bell/, 'felt-bell'],
      [/Platform Six/, 'platform-six'],
      [/Floppy Drive/, 'floppy-drive'],
      [/Bonus Room/, 'bonus-room'],
    ] as const;
    for (const [index, [name, file]] of clips.entries()) {
      await selectSound(page, name);
      await preview(page).focus();
      await page.keyboard.press('Enter');
      await expect.poll(async () => (await played(page))[index]).toContain('/' + file + '-');
    }
    await closeSettings(page);

    // The result is already on screen, so it stays quiet.
    await typeInTerminal(page, 'state=done');
    await waitForTerminal(page, /ok state=done/);
    await expect(rowOf(page, 'Fixture work')).toHaveAttribute('data-needs', 'none');

    await createWorkspace(page, project, 'Codex work');
    await rowOf(page, 'Codex work').click();
    await openTerminal(page, 'Codex');
    await waitForTerminal(page, /status protocol supported/);
    const [claude, codex] = await listSessions(page);
    const both = [claude!.id, codex!.id];
    await page.keyboard.press(chords.newTerminal);
    await expect.poll(async () => (await listSessions(page)).length).toBe(3);

    await report(page, both, 'state=working');
    const states = async () =>
      (await listSessions(page)).flatMap(({ programs }) =>
        programs.filter(({ source }) => source === 'agent').map(({ state }) => state),
      );
    await expect.poll(states).toEqual(['working', 'working']);
    await page.waitForTimeout(1_200);
    expect(await played(page)).toHaveLength(4);
    await report(page, [claude!.id], 'state=blocked:kind=permission');
    await report(page, [codex!.id], 'state=idle');
    await expect.poll(states).toEqual(['blocked', 'idle']);
    await page.waitForTimeout(1_200);
    expect(await played(page)).toHaveLength(4);

    await report(page, both, 'state=done');
    await expect.poll(states).toEqual(['done', 'done']);
    await expect.poll(async () => (await played(page))[4]).toContain('/bonus-room-');
    await report(page, both, 'state=done');
    await page.waitForTimeout(1_200);
    expect(await played(page)).toHaveLength(5);

    await page.reload();
    await expect(rowOf(page, 'Fixture work')).toHaveAttribute('data-needs', 'ready');
    await page.evaluate((id) => window.disnodo.terminal.kill(id), claude!.id);
    await expect
      .poll(async () => (await listSessions(page)).find(({ id }) => id === claude!.id)?.status.kind)
      .toBe('exited');
    const reopened = await page.evaluate(
      ([workspaceId, resume]) =>
        window.disnodo.terminal.create({ workspaceId, resume, size: { rows: 24, cols: 80 } }),
      [workspace.id, claude!.id] as const,
    );
    expect(reopened.ok).toBe(true);
    await page.waitForTimeout(1_200);
    expect(await played(page)).toEqual([]);

    await openSettings(page);
    await expect(sound(page)).toHaveText('Bonus Room');
    await selectSound(page, /^Off/);
    await expect(preview(page)).toBeDisabled();
    await closeSettings(page);
    await report(page, [codex!.id], 'state=working');
    await expect.poll(states).toEqual(['working']);
    await report(page, [codex!.id], 'state=done');
    await expect.poll(states).toEqual(['done']);
    await page.waitForTimeout(1_200);
    expect(await played(page)).toEqual([]);
  } finally {
    await launched.close();
  }
});
