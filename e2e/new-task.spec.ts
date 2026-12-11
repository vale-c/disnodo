import { expect, test } from '@playwright/test';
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
