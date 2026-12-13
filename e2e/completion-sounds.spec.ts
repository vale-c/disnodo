import { copyFile, rm, truncate, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, test, type Page } from '@playwright/test';
import type { TerminalSessionId } from '../src/shared/terminal';
import { sameState } from './launch';
import { chords } from './keys';
import { listSessions, openTerminal, rowOf, typeInTerminal, waitForTerminal } from './ui';
import { createWorkspace, launchWorkspace } from './workspace';

// Observe real playback, including bundled asset loading and decoding.
function observeAudio() {
  const played: string[] = [];
  const started: string[] = [];
  Object.assign(window, { played, started });
  const play = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'play')?.value as (
    this: HTMLMediaElement,
  ) => Promise<void>;
  HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
    const src = this.src;
    started.push(src);
    this.addEventListener('ended', () => played.push(src), { once: true });
    return play.call(this);
  };
}

const played = (page: Page) =>
  page.evaluate(() => (window as unknown as { played: string[] }).played);
const openSettings = async (page: Page) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('tab', { name: 'Notifications' }).click();
};
const closeSettings = async (page: Page) => {
  await page.getByRole('button', { name: 'Close settings' }).click();
  await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeFocused();
};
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

test('previews bundled clips and plays one cue for concurrent unseen turns', async () => {
  const launched = await launchWorkspace({}, { session: 'Claude Code' });
  try {
    const { window: page, workspace, project, userDataDir } = launched;
    await page.evaluate(observeAudio);
    await page.context().addInitScript(observeAudio);

    await openSettings(page);
    await expect(sound(page)).toHaveText('Off');
    await expect(preview(page)).toBeDisabled();
    const clips = [
      [/Orrery/, 'orrery'],
      [/Acquisition/, 'acquisition'],
      [/Track Zero/, 'track-zero'],
      [/Slip Knot/, 'slip-knot'],
    ] as const;
    for (const [index, [name, file]] of clips.entries()) {
      await selectSound(page, name);
      await preview(page).focus();
      await page.keyboard.press('Enter');
      await expect.poll(async () => (await played(page))[index]).toContain('/' + file + '-');
    }
    const cue = join(userDataDir, 'Long cue.wav');
    await writeFile(cue, wave(3));
    await chooseFile(page, 'Import', cue);
    await expect(sound(page)).toHaveText('Custom');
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
    const starts = () => page.evaluate(() => (window as unknown as { started: string[] }).started);
    await expect.poll(async () => (await starts())[4]).toMatch(/^blob:/);
    // A second batch lands while the custom sound is still playing.
    await report(page, both, 'state=working');
    await expect.poll(states).toEqual(['working', 'working']);
    await report(page, both, 'state=done');
    await expect.poll(states).toEqual(['done', 'done']);
    await expect.poll(async () => (await played(page))[4]).toMatch(/^blob:/);
    expect(await starts()).toHaveLength(5);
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
    await expect(sound(page)).toHaveText('Custom');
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

async function chooseFile(page: Page, action: 'Import' | 'Replace', path?: string) {
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: `${action} custom sound` }).click(),
  ]);
  await chooser.setFiles(path ?? []);
}

function wave(seconds: number) {
  const rate = 8000;
  const length = rate * seconds * 2;
  const wav = Buffer.alloc(44 + length);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + length, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(length, 40);
  return wav;
}

test('replaces a custom sound only after validation and plays its saved copy after restart', async () => {
  const info = test.info();
  const state = sameState();
  try {
    let run = await state.launch();
    let page = run.window;
    const original = join(run.userDataDir, 'Original.ogg');
    const replacement = join(run.userDataDir, 'Replacement.ogg');
    const corrupt = join(run.userDataDir, 'Broken.wav');
    const unsupported = join(run.userDataDir, 'Notes.txt');
    const tooBig = join(run.userDataDir, 'Oversized.wav');
    const tooLong = join(run.userDataDir, 'Too long.wav');
    await copyFile('src/renderer/src/settings/sounds/orrery.ogg', original);
    await copyFile('src/renderer/src/settings/sounds/track-zero.ogg', replacement);
    await writeFile(corrupt, wave(6).subarray(0, 29));
    await writeFile(unsupported, 'Plain text');
    await writeFile(tooBig, '');
    await truncate(tooBig, 5_000_001);
    await writeFile(tooLong, wave(6));

    await page.evaluate(observeAudio);
    await openSettings(page);
    await chooseFile(page, 'Import');
    await expect(sound(page)).toHaveText('Off');
    await chooseFile(page, 'Import', original);
    await expect(page.getByTitle('Original.ogg', { exact: true })).toBeVisible();
    await expect(sound(page)).toHaveText('Custom');
    await preview(page).click();
    await expect.poll(async () => (await played(page))[0]).toMatch(/^blob:/);
    await chooseFile(page, 'Replace');
    await expect(page.getByTitle('Original.ogg', { exact: true })).toBeVisible();

    for (const [file, error] of [
      [corrupt, 'Couldn’t read this audio file.'],
      [unsupported, 'Couldn’t read this audio file.'],
      [tooBig, 'Choose an audio file of 5 MB or less.'],
      [tooLong, 'Choose a clip that lasts 5 seconds or less.'],
    ] as const) {
      await chooseFile(page, 'Replace', file);
      await expect(page.getByRole('status').filter({ hasText: error })).toBeVisible();
      await expect(page.getByTitle('Original.ogg', { exact: true })).toBeVisible();
      await expect(sound(page)).toHaveText('Custom');
    }

    await preview(page).click();
    await expect.poll(async () => (await played(page))[1]).toMatch(/^blob:/);
    await selectSound(page, /^Off/);
    await chooseFile(page, 'Replace', replacement);
    await expect(page.getByTitle('Replacement.ogg', { exact: true })).toBeVisible();
    await expect(sound(page)).toHaveText('Off');
    await selectSound(page, /^Custom/);
    await rm(original);
    await rm(replacement);
    await run.close();

    run = await state.launch();
    page = run.window;
    await page.evaluate(observeAudio);
    await openSettings(page);
    await expect(sound(page)).toHaveText('Custom');
    await expect(page.getByTitle('Replacement.ogg', { exact: true })).toBeVisible();
    await preview(page).click();
    await expect.poll(async () => (await played(page))[0]).toMatch(/^blob:/);

    const row = page.getByRole('tabpanel', { name: 'Notifications' });
    for (const theme of ['Light', 'Dark']) {
      await page.getByRole('tab', { name: 'Appearance' }).click();
      await page.getByRole('radio', { name: theme, exact: true }).click();
      await expect(page.locator('html')).toHaveCSS('color-scheme', theme.toLowerCase());
      await page.getByRole('tab', { name: 'Notifications' }).click();
      const path = info.outputPath(`custom-sound-${theme.toLowerCase()}.png`);
      await row.screenshot({ path });
      await info.attach(`custom-sound-${theme.toLowerCase()}`, { path });
    }

    // Damage the saved bytes to exercise a real decoder failure on playback.
    const db = new DatabaseSync(join(run.userDataDir, 'state.db'));
    try {
      db.prepare("UPDATE preferences SET value = ? WHERE key = 'completion-audio'").run(
        Buffer.from('Corrupt audio'),
      );
    } finally {
      db.close();
    }
    await preview(page).click();
    await expect(
      page.getByRole('status').filter({ hasText: 'Couldn’t play the custom sound.' }),
    ).toBeVisible();
    expect(await played(page)).toHaveLength(1);
    await page.getByRole('button', { name: 'Remove custom sound' }).click();
    await expect(sound(page)).toHaveText('Off');
    await expect(preview(page)).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Import custom sound' })).toBeFocused();
    expect(await page.evaluate(() => window.disnodo.settings.completionAudio())).toBeNull();

    await run.close();
    run = await state.launch();
    await openSettings(run.window);
    await expect(sound(run.window)).toHaveText('Off');
    await expect(run.window.getByRole('button', { name: 'Import custom sound' })).toBeVisible();
  } finally {
    await state.dispose();
  }
});
