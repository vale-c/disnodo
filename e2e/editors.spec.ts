import { execFileSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { chords } from './keys';
import { sameState } from './launch';
import { rowOf, runFromPalette } from './ui';
import { addProject, createRepo, createWorkspace } from './workspace';

const firstTask = 'First task';
const secondTask = 'Second task';

const taskMenu = (page: Page) => page.getByRole('menu');
const editorPicker = (page: Page) => page.getByRole('dialog', { name: 'Open in editor' });

async function editorFixture(editors: readonly string[]) {
  const cache = join(homedir(), '.cache', 'agent-work');
  await mkdir(cache, { recursive: true });
  const root = await mkdtemp(join(cache, 'disnodo-e2e-editors.'));
  const bin = join(root, 'bin');
  const log = join(root, 'launches');
  const workspaces = join(root, 'worktrees with spaces');
  const state = sameState(
    { PATH: bin, EDITOR_LOG: log, DISNODO_WORKSPACES_DIR: workspaces },
    { userDataDir: join(root, 'profile') },
  );
  const repo = await createRepo();
  try {
    await mkdir(bin);
    await symlink(execFileSync('which', ['git'], { encoding: 'utf8' }).trim(), join(bin, 'git'));
    for (const editor of editors) {
      const file = join(bin, editor);
      await writeFile(
        file,
        `#!/bin/sh\nprintf '%s\\t%s\\t%s\\t%s\\n' '${editor}' "$#" "$1" "$PWD" >> "$EDITOR_LOG"\n`,
      );
      await chmod(file, 0o755);
    }

    const app = await state.launch();
    const project = await addProject(app, repo.root);
    const first = await createWorkspace(app.window, project, firstTask);
    const second = await createWorkspace(app.window, project, secondTask);
    return {
      ...app,
      firstPath: first.path,
      secondPath: second.path,
      launches: async () =>
        (await readFile(log, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean),
      removeEditor: (editor: string) => rm(join(bin, editor)),
      reopen: () => state.launch(),
      dispose,
    };
  } catch (error) {
    await dispose();
    throw error;
  }

  async function dispose() {
    await state.dispose();
    await repo.remove();
    await rm(root, { recursive: true, force: true });
  }
}

const record = (editor: string, folder: string) => `${editor}\t1\t${folder}\t${folder}`;

test('with no editor, the task menu and palette open the worktree folder', async () => {
  const fixture = await editorFixture([]);
  const { app, window: page, secondPath } = fixture;
  try {
    const folders = await app.evaluateHandle(({ shell }) => {
      const opened: string[] = [];
      shell.openPath = (path) => {
        opened.push(path);
        return Promise.resolve('');
      };
      return opened;
    });

    await rowOf(page, firstTask).click();
    await rowOf(page, secondTask).click({ button: 'right' });
    await expect(taskMenu(page).getByRole('menuitem', { name: /^Open in / })).toHaveCount(0);
    await taskMenu(page).getByRole('menuitem', { name: 'Open task folder' }).click();
    await expect.poll(() => folders.jsonValue()).toEqual([secondPath]);

    await rowOf(page, secondTask).click();
    await runFromPalette(page, 'open task folder', /^Open task folder$/);
    await expect.poll(() => folders.jsonValue()).toEqual([secondPath, secondPath]);
    await page.getByRole('button', { name: 'Settings' }).click();
    await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
    await expect(page.getByText('Editor', { exact: true })).toHaveCount(0);
  } finally {
    await fixture.dispose();
  }
});

test('a sole editor opens directly for the task that owns the menu', async () => {
  const fixture = await editorFixture(['code']);
  const { window: page, firstPath, secondPath } = fixture;
  try {
    await rowOf(page, firstTask).click();
    await rowOf(page, secondTask).click({ button: 'right' });
    await taskMenu(page).getByRole('menuitem', { name: 'Open in VS Code', exact: true }).click();
    await expect.poll(fixture.launches).toEqual([record('code', secondPath)]);
    await expect(editorPicker(page)).toBeHidden();

    await runFromPalette(page, 'open in vs code', /^Open in VS Code$/);
    await expect
      .poll(fixture.launches)
      .toEqual([record('code', secondPath), record('code', firstPath)]);
  } finally {
    await fixture.dispose();
  }
});

test('a choice is contextual, survives restart, and can be changed from another task', async () => {
  const fixture = await editorFixture(['code', 'cursor']);
  const { window: page, firstPath, secondPath } = fixture;
  try {
    await rowOf(page, firstTask).click();
    await runFromPalette(page, 'open in editor', /^Open in editor…$/);
    await expect(editorPicker(page).getByRole('combobox')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(editorPicker(page)).toBeHidden();
    const first = rowOf(page, firstTask);
    await first.focus();
    await page.keyboard.press('Shift+F10');
    await taskMenu(page).getByRole('menuitem', { name: 'Open in editor…' }).click();
    await expect(editorPicker(page).getByRole('combobox')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(first).toBeFocused();
    expect(await fixture.launches()).toEqual([]);

    await rowOf(page, secondTask).click({ button: 'right' });
    await taskMenu(page).getByRole('menuitem', { name: 'Open in editor…' }).click();
    const filter = editorPicker(page).getByRole('combobox');
    await expect(filter).toBeFocused();
    await filter.fill('cursor');
    await expect(editorPicker(page).getByRole('option')).toHaveText('Cursor');
    await filter.press('Enter');
    await expect.poll(fixture.launches).toEqual([record('cursor', secondPath)]);
    await fixture.close();

    const restarted = (await fixture.reopen()).window;
    const active = rowOf(restarted, firstTask);
    await active.click();
    await runFromPalette(restarted, 'open in cursor', /^Open in Cursor$/);
    await expect
      .poll(fixture.launches)
      .toEqual([record('cursor', secondPath), record('cursor', firstPath)]);

    await active.focus();
    await rowOf(restarted, secondTask).click({ button: 'right' });
    await taskMenu(restarted).getByRole('menuitem', { name: 'Open in another editor…' }).click();
    await editorPicker(restarted).getByRole('option', { name: 'VS Code' }).click();
    await expect(active).toBeFocused();
    await expect
      .poll(fixture.launches)
      .toEqual([
        record('cursor', secondPath),
        record('cursor', firstPath),
        record('code', secondPath),
      ]);

    await runFromPalette(restarted, 'open in vs code', /^Open in VS Code$/);
    await expect
      .poll(fixture.launches)
      .toEqual([
        record('cursor', secondPath),
        record('cursor', firstPath),
        record('code', secondPath),
        record('code', firstPath),
      ]);

    await restarted.keyboard.press(chords.palette);
    await restarted.getByRole('combobox').fill('use cursor as the editor');
    await expect(
      restarted.getByRole('status').filter({ hasText: 'No matching tasks or commands' }),
    ).toBeVisible();
    await restarted.keyboard.press('Escape');

    await rowOf(restarted, secondTask).click({ button: 'right' });
    await taskMenu(restarted).getByRole('menuitem', { name: 'Open in another editor…' }).click();
    await fixture.removeEditor('cursor');
    await editorPicker(restarted).getByRole('option', { name: 'Cursor' }).click();
    await expect(restarted.getByText(/Cursor is not on the login shell/)).toBeVisible();

    await rowOf(restarted, secondTask).click({ button: 'right' });
    await expect(
      taskMenu(restarted).getByRole('menuitem', { name: 'Open in VS Code' }),
    ).toBeVisible();
    await expect(
      taskMenu(restarted).getByRole('menuitem', { name: 'Open in another editor…' }),
    ).toHaveCount(0);
  } finally {
    await fixture.dispose();
  }
});
