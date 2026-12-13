import { appendFile, glob, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { createAgentShim } from './agent-shim';
import { chords } from './keys';
import { answerConfirmations, quitApp, sameState } from './launch';
import { listSessions, rowOf, runFromPalette, waitForTerminal } from './ui';
import { addProject, choose, createRepo } from './workspace';

test('a task without a project starts, resumes and hands off in the same folder', async () => {
  const shim = await createAgentShim();
  const repo = await createRepo();
  const runs = sameState(shim.env);
  try {
    const first = await runs.launch();
    const page = first.window;
    const prompt = page.getByRole('textbox', { name: 'Prompt' });
    await choose(page, 'Agent', 'Codex');
    await expect(prompt).toBeFocused();
    const notes = join(shim.dir, 'notes.txt');
    await writeFile(notes, 'Notes about API pagination');
    await first.app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] });
    }, notes);
    await page.getByRole('button', { name: 'Attach files' }).click();
    await expect(page.getByRole('button', { name: 'Remove notes.txt' })).toBeVisible();

    const title = 'Explore API pagination';
    await prompt.fill(title);
    await prompt.press('Enter');
    await waitForTerminal(page, /status protocol supported/);
    await expect(rowOf(page, title)).toBeVisible();
    await expect(page.getByRole('button', { name: /^Show dock/ })).toHaveCount(0);
    await expect(page.getByRole('group', { name: 'Service' })).toHaveCount(0);
    const [task] = await page.evaluate(() => window.disnodo.workspaces.list());
    if (!task) throw new Error('The task was not recorded');
    const folder = join(first.userDataDir, 'tasks', task.id);
    expect(task).toMatchObject({ projectId: null, branch: null, path: folder });
    if (process.platform !== 'win32') expect((await stat(folder)).mode & 0o777).toBe(0o700);
    await expect(stat(join(folder, '.git'))).rejects.toMatchObject({ code: 'ENOENT' });
    expect((await shim.codexRuns())[0]?.at(-1)).toContain(JSON.stringify(notes));
    const resumeId = await readFile(shim.codexIdFile, 'utf8');
    await expect.poll(async () => (await listSessions(page))[0]?.resumeId).toBe(resumeId);
    const [session] = await listSessions(page);
    expect(session?.cwd).toBe(folder);
    await writeFile(join(folder, 'draft.md'), 'Compare cursor and offset pagination.');

    await quitApp(first);
    const second = await runs.launch();
    await rowOf(second.window, title).click();
    await second.window.getByRole('button', { name: 'Reopen Codex' }).click();
    await waitForTerminal(second.window, /status protocol supported/);
    expect((await listSessions(second.window))[0]).toMatchObject({
      id: session?.id,
      cwd: folder,
      resumeId,
    });
    expect((await shim.codexRuns())[1]).toContain(resumeId);

    const rollout = await glob('sessions/*/*/*/rollout-*.jsonl', { cwd: shim.codexHome }).next();
    if (rollout.done) throw new Error('The Codex stand-in saved no rollout');
    await appendFile(
      join(shim.codexHome, rollout.value),
      JSON.stringify({
        type: 'event_msg',
        payload: { type: 'user_message', message: title },
      }) + '\n',
    );
    await runFromPalette(second.window, 'Hand off', /Hand off to/);
    const handoff = second.window.getByRole('dialog', { name: 'Hand off from Codex' });
    await expect(handoff.getByRole('textbox', { name: 'Handoff note' })).toHaveValue(
      new RegExp(title),
    );
    await handoff.getByRole('button', { name: 'Start Claude Code' }).click();
    await expect
      .poll(async () => (await listSessions(second.window)).map(({ cwd }) => cwd))
      .toEqual([folder, folder]);

    const project = await addProject(second, repo.root);
    await second.window.getByRole('button', { name: `New task in ${project.name}` }).click();
    await expect(second.window.getByRole('form', { name: 'New task' })).toContainText(
      'New branch from main',
    );
    await choose(second.window, 'Project', 'No project');
    await expect(second.window.getByRole('form', { name: 'New task' })).not.toContainText(
      'New branch',
    );
    await rowOf(second.window, title).click();
    await second.window.keyboard.press(chords.palette);
    const palette = second.window.getByRole('dialog', { name: 'Command palette' });
    await palette.getByRole('combobox').fill('Move to project');
    await expect(palette.getByRole('option', { name: 'Move to project' })).toHaveCount(0);
    await second.window.keyboard.press('Escape');
    await rowOf(second.window, title).click({ button: 'right' });
    const menu = second.window.getByRole('menu');
    await expect(menu.getByRole('menuitem', { name: 'Copy branch name' })).toHaveCount(0);
    await expect(menu.getByRole('menuitem', { name: 'Move to project' })).toHaveCount(0);
    await answerConfirmations(second.app, 0);
    await menu.getByRole('menuitem', { name: 'Forget task' }).click();
    await expect(rowOf(second.window, title)).toHaveCount(0);
    expect(await readFile(join(folder, 'draft.md'), 'utf8')).toContain('pagination');
  } finally {
    await runs.dispose();
    await repo.remove();
    await shim.remove();
  }
});
