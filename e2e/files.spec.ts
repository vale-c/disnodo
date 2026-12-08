import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { answerConfirmations, askedConfirmations, quitApp } from './quit-helpers';
import { launchWorkspace, type LaunchedWorkspace } from './workspace';

// The Files panel edits a file by hand. A save never overwrites a write it has not seen,
// and unsaved edits survive leaving the file and stop a quit that would lose them.

const save = (page: Page) => page.keyboard.press('ControlOrMeta+s');
const unsavedMark = (page: Page) =>
  page.locator('[class*="readerBar"]').getByRole('img', { name: 'Unsaved changes' });

async function openReadme(launched: LaunchedWorkspace) {
  const page = launched.window;
  await page.getByRole('tab', { name: /^Files/ }).click();
  await page
    .getByRole('list', { name: 'Files' })
    .getByRole('button', { name: 'README.md' })
    .click();
  const editor = page.getByRole('textbox', { name: 'Contents of README.md' });
  await expect(editor).toBeFocused();
  return editor;
}

test('a file is edited, searched and saved by hand, and an agent’s write is never overwritten', async () => {
  const launched = await launchWorkspace({}, { terminal: false });
  const page = launched.window;
  const readme = join(launched.worktree, 'README.md');
  const onDisk = () => readFile(readme, 'utf8');
  try {
    const editor = await openReadme(launched);
    await expect(editor).toContainText('# Fixture');

    // Typing marks the file unsaved and leaves the disk alone until the save.
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type('Edited by hand');
    await expect(unsavedMark(page)).toBeVisible();
    expect(await onDisk()).toBe('# Fixture\n');
    await save(page);
    await expect.poll(onDisk).toBe('# Fixture\nEdited by hand');
    await expect(unsavedMark(page)).toBeHidden();
    // Changes follows the save on its own.
    await expect(page.getByRole('button', { name: /View change/ })).toBeVisible();

    // Search opens over the file; Escape closes it before it leaves the file.
    await page.keyboard.press('ControlOrMeta+f');
    const find = page.getByRole('textbox', { name: 'Find' });
    await expect(find).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(find).toBeHidden();
    await expect(editor).toBeVisible();

    // With nothing unsaved, an agent's write shows as it lands.
    await writeFile(readme, '# Fixture\nEdited by hand\nAgent line\n');
    await expect(editor).toContainText('Agent line');
    await expect(unsavedMark(page)).toBeHidden();

    // With edits unsaved, an agent's write stops the save and the agent's text stays.
    await editor.click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type('Mine');
    await expect(unsavedMark(page)).toBeVisible();
    await writeFile(readme, 'Agent rewrote it\n');
    const notice = page.getByRole('alert').filter({ hasText: 'changed on disk' });
    await expect(notice).toBeVisible();
    await save(page);
    await page.waitForTimeout(500);
    expect(await onDisk()).toBe('Agent rewrote it\n');
    await expect(editor).toContainText('Mine');

    // Keeping the edits is a choice, and the next save makes it.
    await notice.getByRole('button', { name: 'Keep my edits' }).click();
    await expect(notice).toBeHidden();
    await save(page);
    await expect.poll(onDisk).toBe('# Fixture\nEdited by hand\nAgent line\nMine');

    // Taking the disk's text can be undone.
    await page.keyboard.type(' again');
    await writeFile(readme, 'Agent once more\n');
    await notice.getByRole('button', { name: 'Use disk version' }).click();
    await expect(editor).toContainText('Agent once more');
    await expect(unsavedMark(page)).toBeHidden();
    await editor.click();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(editor).toContainText('Mine again');
    await expect(unsavedMark(page)).toBeVisible();
    expect(await onDisk()).toBe('Agent once more\n');
    await quitApp(launched);
  } finally {
    await launched.close();
  }
});

test('unsaved edits outlive leaving the file and stop a quit that would lose them', async () => {
  const launched = await launchWorkspace({}, { terminal: false });
  const { app, window: page } = launched;
  try {
    await openReadme(launched);
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type('Draft');

    // Escape goes back to the tree; the file is marked there, and its edits come back with it.
    await page.keyboard.press('Escape');
    const row = page
      .getByRole('list', { name: 'Files' })
      .getByRole('button', { name: 'README.md' });
    await expect(row.getByRole('img', { name: 'Unsaved changes' })).toBeVisible();
    await page.getByRole('tab', { name: /^Changes/ }).click();
    const editor = await openReadme(launched);
    await expect(editor).toContainText('Draft');
    expect(await readFile(join(launched.worktree, 'README.md'), 'utf8')).toBe('# Fixture\n');

    // Quitting asks first, and Cancel keeps the app and the edits.
    await answerConfirmations(app, 1);
    await app.evaluate(({ app: electronApp }) => {
      setImmediate(() => {
        electronApp.quit();
      });
    });
    await expect
      .poll(() => askedConfirmations(app))
      .toEqual(['Quit with unsaved changes in README.md?']);
    await expect(editor).toContainText('Draft');
    await quitApp(launched);
  } finally {
    await launched.close();
  }
});

test('an agent’s write keeps a CRLF file’s line endings, and a revert to older bytes shows', async () => {
  const launched = await launchWorkspace({}, { terminal: false });
  const page = launched.window;
  const readme = join(launched.worktree, 'README.md');
  const lines = () => page.locator('.cm-content .cm-line').allTextContents();
  try {
    await writeFile(readme, 'one\r\ntwo\r\n');
    const editor = await openReadme(launched);
    await expect.poll(lines).toEqual(['one', 'two', '']);

    // Following the agent is not an edit: nothing is marked unsaved.
    await writeFile(readme, 'one\r\ntwo\r\nthree\r\n');
    await expect.poll(lines).toEqual(['one', 'two', 'three', '']);
    await expect(unsavedMark(page)).toBeHidden();

    // A save writes the file's own line ending.
    await editor.click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type('four');
    await save(page);
    await expect.poll(() => readFile(readme, 'utf8')).toBe('one\r\ntwo\r\nthree\r\nfour');
    await expect(unsavedMark(page)).toBeHidden();

    // Going back to bytes the editor held before is a write like any other.
    await page.waitForTimeout(2_000);
    await writeFile(readme, 'one\r\ntwo\r\nthree\r\n');
    await expect.poll(lines).toEqual(['one', 'two', 'three', '']);
    await expect(unsavedMark(page)).toBeHidden();
  } finally {
    await launched.close();
  }
});
