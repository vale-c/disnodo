import { readFile, readdir, realpath, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  listSessions,
  openTerminal,
  rowOf,
  startSession,
  terminalText,
  waitForTerminal,
} from './ui';
import { choose, createWorkspace, launchWorkspace } from './workspace';
import { answerConfirmations } from './launch';

const png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQI12NoYGj4DwAEBAIAeCFUgQAAAABJRU5ErkJggg==';

async function dropFiles(page: Page, target: Locator, files: string[]): Promise<void> {
  const box = await target.boundingBox();
  if (!box) throw new Error('The drop target is hidden.');
  const cdp = await page.context().newCDPSession(page);
  try {
    const data = { items: [], files, dragOperationsMask: 1 };
    const x = Math.round(box.x + box.width / 2);
    const y = Math.round(box.y + box.height / 2);
    for (const type of ['dragEnter', 'dragOver', 'drop'] as const) {
      await cdp.send('Input.dispatchDragEvent', { type, x, y, data });
    }
  } finally {
    await cdp.detach();
  }
}

test('attachments stay in the task draft until Start and missing files block launch', async () => {
  const launched = await launchWorkspace({}, { session: false });
  try {
    const { app, window: page, project, shim } = launched;
    await page.getByRole('button', { name: 'New task in ' + project.name }).click();
    await choose(page, 'Agent', 'Codex');
    const composer = page.getByRole('form', { name: 'New task' });
    const prompt = composer.getByRole('textbox', { name: 'Prompt' });
    const start = composer.getByRole('button', { name: 'Start task' });
    const original = join(shim.dir, 'build notes.txt');
    const removed = join(shim.dir, 'extra notes.txt');
    const missing = join(shim.dir, 'missing file.txt');
    const screenshot = join(shim.dir, 'Screenshot 1.png');
    await writeFile(original, 'build notes');
    await writeFile(removed, 'extra notes');
    await writeFile(missing, 'remove on disk');
    await writeFile(screenshot, 'temporary screenshot fixture');
    const attachments = join(launched.userDataDir, 'attachments');
    const stored = () => readdir(attachments).catch(() => []);
    await prompt.fill('Read the attachment');
    const empty = await prompt.boundingBox();
    await app.evaluate(async ({ clipboard, ClipboardItem }, image) => {
      const blob = new Blob([new Uint8Array(Buffer.from(image, 'base64'))], { type: 'image/png' });
      await clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    }, png);
    await prompt.press(process.platform === 'darwin' ? 'Meta+v' : 'Control+v');
    await expect(composer.getByRole('button', { name: 'Remove Screenshot.png' })).toBeVisible();
    await expect.poll(stored).toHaveLength(1);
    await composer.getByRole('button', { name: 'Remove Screenshot.png' }).click();
    await expect.poll(stored).toHaveLength(0);

    await dropFiles(page, prompt, [original, removed, screenshot]);
    await expect(composer.getByRole('button', { name: 'Remove build notes.txt' })).toBeVisible();
    await expect.poll(stored).toHaveLength(1);
    expect(await listSessions(page)).toEqual([]);
    await composer.getByRole('button', { name: 'Remove Screenshot 1.png' }).click();
    await expect.poll(stored).toHaveLength(0);
    expect(await readFile(screenshot, 'utf8')).toBe('temporary screenshot fixture');
    await composer.getByRole('button', { name: 'Remove extra notes.txt' }).click();

    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] });
    }, missing);
    await composer.getByRole('button', { name: 'Attach files' }).click();
    await expect(composer.getByRole('button', { name: 'Remove missing file.txt' })).toBeVisible();
    await unlink(missing);
    await start.click();
    await expect(composer.getByRole('alert')).toHaveText(/missing file\.txt.*unreadable/);
    expect(await listSessions(page)).toEqual([]);
    expect(await page.evaluate(() => window.disnodo.workspaces.list())).toHaveLength(1);
    await composer.getByRole('button', { name: 'Remove missing file.txt' }).click();
    await composer.getByRole('button', { name: 'Remove build notes.txt' }).click();
    expect(await prompt.boundingBox()).toEqual(empty);

    await dropFiles(page, prompt, [original]);
    await expect(composer.getByRole('button', { name: 'Remove build notes.txt' })).toBeVisible();
    await start.click();
    await expect(rowOf(page, 'Read the attachment')).toBeVisible();
    await expect.poll(() => shim.codexRuns()).toHaveLength(1);
    const [args] = await shim.codexRuns();
    expect(args?.at(-1)).toContain(JSON.stringify(original));
    expect(args?.at(-1)).not.toContain('extra notes.txt');
    expect(args?.at(-1)).not.toContain('missing file.txt');
    expect(await readFile(original, 'utf8')).toBe('build notes');
    expect(await readFile(removed, 'utf8')).toBe('extra notes');
  } finally {
    await launched.close();
  }
});

test('dropping files pastes into the focused agent without submitting', async () => {
  const agent = `'${process.execPath}' '${join(process.cwd(), 'e2e/fixtures/paste-agent.mjs')}'`;
  const launched = await launchWorkspace(
    {},
    { agents: { claude: `${agent} "$(dirname "$0")/received"` }, session: false },
  );
  try {
    const { app, window: page, shim } = launched;
    const screenshot = join(shim.dir, 'Screenshot follow-up.png');
    const notes = join(shim.dir, 'build notes.txt');
    const log = join(shim.dir, 'received');
    const attachments = join(launched.userDataDir, 'attachments');
    await writeFile(screenshot, 'temporary screenshot fixture');
    await writeFile(notes, 'build notes');

    await openTerminal(page, 'Claude Code');
    await waitForTerminal(page, /paste agent ready/);
    const [session] = await listSessions(page);
    const terminal = page.getByTestId('terminal').filter({ visible: true });
    await dropFiles(page, terminal, [screenshot, notes]);

    const received = () => readFile(log, 'utf8').catch(() => '');
    await expect.poll(received).toContain(JSON.stringify(notes));
    const [copy] = await readdir(attachments);
    const image = await realpath(join(attachments, copy!, 'image.png'));
    const paste = (value: string) => `\x1b[200~${value}\x1b[201~`;
    expect(await received()).toBe(
      paste(JSON.stringify(image)) + paste(` ${JSON.stringify(notes)} `),
    );
    await expect.poll(() => readFile(image, 'utf8')).toBe('temporary screenshot fixture');

    await answerConfirmations(app, 0);
    expect(await page.evaluate((id) => window.disnodo.terminal.close(id), session!.id)).toBe(true);
    await expect.poll(() => readdir(attachments)).toEqual([]);
    expect(await readFile(screenshot, 'utf8')).toBe('temporary screenshot fixture');
    expect(await readFile(notes, 'utf8')).toBe('build notes');
  } finally {
    await launched.close();
  }
});

test('a clipboard read cannot submit or follow focus to another terminal', async () => {
  test.skip(process.platform === 'darwin', 'uses the Linux terminal paste chord');
  const agent = `'${process.execPath}' '${join(process.cwd(), 'e2e/fixtures/paste-agent.mjs')}'`;
  const launched = await launchWorkspace(
    {},
    { agents: { claude: `${agent} "$(dirname "$0")/received"` }, session: false },
  );
  try {
    const { app, window: page, project, shim } = launched;
    await createWorkspace(page, project, 'Second');
    await startSession(page, 'Second', 'Terminal');
    await rowOf(page, 'Fixture work').click();
    await openTerminal(page, 'Claude Code');
    await waitForTerminal(page, /paste agent ready/);
    await app.evaluate(({ clipboard, ClipboardItem }, image) => {
      const probe = globalThis as { releasePaste?: () => void };
      const blob = new Blob([new Uint8Array(Buffer.from(image, 'base64'))], { type: 'image/png' });
      clipboard.read = () =>
        new Promise((resolve) => {
          probe.releasePaste = () => {
            resolve([new ClipboardItem({ 'image/png': blob })]);
          };
        });
    }, png);

    await page.keyboard.press('Control+Shift+v');
    await expect
      .poll(() => app.evaluate(() => !!(globalThis as { releasePaste?: () => void }).releasePaste))
      .toBe(true);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('status')).toContainText('Wait for the attachments');
    await rowOf(page, 'Second').click();
    await app.evaluate(() => {
      (globalThis as { releasePaste?: () => void }).releasePaste?.();
    });
    await page.keyboard.type('echo second-ready');
    await expect.poll(() => terminalText(page)).toContain('echo second-ready');
    expect(await terminalText(page)).not.toContain('image.png');

    await rowOf(page, 'Fixture work').click();
    await page.keyboard.type('first-ready');
    await expect
      .poll(() => readFile(join(shim.dir, 'received'), 'utf8').catch(() => ''))
      .toBe('first-ready');
    await expect(readdir(join(launched.userDataDir, 'attachments'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  } finally {
    await launched.close();
  }
});

test('projectless drafts have independent limits and can only discard their own copies', async () => {
  const app = await launchWorkspace({}, { session: false });
  try {
    const { window: page } = app;
    const copies = join(app.userDataDir, 'attachments');
    const stored = () => readdir(copies).catch(() => []);
    const originals = await Promise.all(
      Array.from({ length: 11 }, async (_, index) => {
        const file = join(app.shim.dir, `notes-${index}.txt`);
        await writeFile(file, 'notes');
        return file;
      }),
    );
    await app.app.evaluate(
      ({ dialog, clipboard, ClipboardItem }, { files, image }) => {
        dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: files });
        const blob = new Blob([new Uint8Array(Buffer.from(image, 'base64'))], {
          type: 'image/png',
        });
        return clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      },
      { files: originals, image: png },
    );

    const filled = await page.evaluate(() => window.disnodo.attachments.pick(null));
    expect(filled.ok && filled.value.length).toBe(11);
    await page.getByRole('button', { name: 'New task', exact: true }).click();
    await page
      .getByRole('textbox', { name: 'Prompt' })
      .press(process.platform === 'darwin' ? 'Meta+v' : 'Control+v');
    await expect.poll(stored).toHaveLength(1);
    const result = await page.evaluate(async () => {
      const api = window.disnodo.attachments;
      const ordinary = { kind: 'draft', projectId: null } as const;
      const theme = { ...ordinary, draftId: 'theme' };
      const added = await api.pick(null, 'theme');
      if (!added.ok) return { added };
      const ids = added.value.map(({ id }) => id);
      const wrongDraft = await api.check(null, ids);
      await api.discard(ordinary, ids);
      const correctDraft = await api.check(null, ids, 'theme');
      await api.discard(theme, ids);
      const discarded = await api.check(null, ids, 'theme');
      const full = await api.pick(null);
      return { added, wrongDraft, correctDraft, discarded, full };
    });
    expect(result).toMatchObject({
      added: { ok: true },
      wrongDraft: { ok: false },
      correctDraft: { ok: true },
      discarded: { ok: false },
      full: { ok: false, error: 'Attach up to 12 files.' },
    });
    await expect.poll(stored).toHaveLength(1);
    await page.reload();
    await expect.poll(stored).toHaveLength(0);
  } finally {
    await app.close();
  }
});
