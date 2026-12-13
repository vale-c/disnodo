import { readFile, readdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { createAgentShim } from './agent-shim';
import { launchApp } from './launch';
import { chords } from './keys';
import { listSessions, rowOf } from './ui';
import { addProject, choose, createRepo, launchWorkspace } from './workspace';

test('switch projects without mixing drafts and create a task in the selected project', async () => {
  const secondRepo = await createRepo();
  const launched = await launchWorkspace({}, { session: false });
  try {
    const { project: first, window: page } = launched;
    const second = await addProject(launched, secondRepo.root);
    await page.getByRole('button', { name: `New task in ${first.name}` }).click();
    const prompt = page.getByRole('textbox', { name: 'Prompt' });
    await expect(prompt).toBeFocused();
    await prompt.fill('Review the API');
    const fast = page.getByRole('button', { name: 'Fast', exact: true });
    await fast.click();
    await expect(fast).toHaveAttribute('aria-pressed', 'true');

    await choose(page, 'Project', second.name);
    await expect(prompt).toBeFocused();
    await expect(prompt).toHaveValue('');
    await expect(fast).toHaveAttribute('aria-pressed', 'true');
    await prompt.fill('Fix the navigation');

    await choose(page, 'Agent', 'Choose an agent later');
    const name = page.getByRole('textbox', { name: 'Task name' });
    await expect(name).toBeFocused();
    await expect(name).toHaveValue('');
    await name.fill('Inspect the navigation');

    await choose(page, 'Project', first.name);
    await expect(prompt).toHaveValue('Review the API');
    await choose(page, 'Project', second.name);
    await expect(prompt).toHaveValue('Fix the navigation');
    await choose(page, 'Agent', 'Choose an agent later');
    await expect(name).toHaveValue('Inspect the navigation');
    await name.press('Enter');

    await expect(rowOf(page, 'Inspect the navigation')).toHaveAttribute('aria-current', 'true');
    const tasks = await page.evaluate(() => window.disnodo.workspaces.list());
    expect(tasks.find((task) => task.name === 'Inspect the navigation')?.projectId).toBe(second.id);
    expect(await listSessions(page)).toEqual([]);
    await page.keyboard.press(chords.newTask);
    await expect(prompt).toHaveValue('Fix the navigation');
  } finally {
    await launched.close();
    await secondRepo.remove();
  }
});

test('a theme draft survives launch failure and is discarded on exit', async () => {
  const shim = await createAgentShim();
  const app = await launchApp({ ...shim.env, PATH: shim.dir });
  const page = app.window;
  try {
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('button', { name: 'Manage' }).click();
    await page.getByRole('menuitem', { name: 'Ask an agent' }).click();
    const prompt = page.getByRole('textbox', { name: 'Prompt' });
    await expect(prompt).toHaveValue(/Design a Disnodo theme/);
    const png = await readFile(join('build', 'icon.png'), 'base64');
    await app.app.evaluate(({ clipboard, ClipboardItem }, image) => {
      const blob = new Blob([new Uint8Array(Buffer.from(image, 'base64'))], {
        type: 'image/png',
      });
      return clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    }, png);
    const copies = () =>
      readdir(join(app.userDataDir, 'attachments')).catch((error: unknown) => {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return [];
        throw error;
      });
    await prompt.press(process.platform === 'darwin' ? 'Meta+v' : 'Control+v');
    await expect.poll(copies).toHaveLength(1);
    await prompt.fill('Cancelled theme idea');
    await prompt.press('Escape');
    await expect(prompt).toHaveValue('');
    await expect.poll(copies).toHaveLength(0);
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('button', { name: 'Manage' }).click();
    await page.getByRole('menuitem', { name: 'Ask an agent' }).click();
    await expect(prompt).toHaveValue(/Design a Disnodo theme/);
    await choose(page, 'Agent', 'Codex');
    await prompt.press(process.platform === 'darwin' ? 'Meta+v' : 'Control+v');
    await expect.poll(copies).toHaveLength(1);
    await unlink(join(shim.dir, 'codex'));
    await page.getByRole('button', { name: 'Start task' }).click();
    await expect(page.getByText('Codex is no longer available.', { exact: true })).toBeVisible();
    await expect(prompt).toHaveValue(/Design a Disnodo theme/);
    await expect.poll(copies).toHaveLength(1);
    await page.reload();
    await expect(prompt).toHaveValue('');
    await expect.poll(copies).toHaveLength(0);
  } finally {
    await app.close();
    await shim.remove();
  }
});
