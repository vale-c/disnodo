import { expect, test } from '@playwright/test';
import { createWorkspace, launchWorkspace } from './workspace';

test('new task artwork counts open tasks, previews each choice, and persists', async () => {
  const launched = await launchWorkspace({}, { session: false });
  const { window: page, project } = launched;
  try {
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
    const newTask = page.getByRole('button', { name: `New task in ${project.name}` });
    const settings = page.getByRole('button', { name: 'Settings', exact: true });
    const preview = page.locator('[data-artwork-preview] canvas');
    const threads = page.locator('section[aria-label="Terminal"] canvas[data-artwork]');
    const choice = (group: string, name: string) =>
      page.getByRole('radiogroup', { name: group }).getByRole('radio', { name, exact: true });

    await newTask.click();
    await expect(threads).toHaveAttribute('data-artwork', 'braid');
    const before = Number(await threads.getAttribute('data-tasks'));
    await createWorkspace(page, project, 'Another task');
    await newTask.click();
    await expect(threads).toHaveAttribute('data-tasks', String(before + 1));

    await settings.click();
    await page.getByRole('tab', { name: 'Interface' }).click();
    await choice('Threads', 'Silk').click();
    await expect(preview).toHaveAttribute('data-artwork', 'silk');
    await expect(threads).toHaveAttribute('data-artwork', 'silk');
    await choice('Colour', 'Vivid').click();
    await page.getByRole('button', { name: 'Surprise me' }).click();
    await expect(preview).not.toHaveAttribute('data-artwork', 'silk');

    await choice('Threads', 'Off').click();
    await expect(preview).toHaveCount(0);
    await expect(threads).toHaveCount(0);
    await expect(page.getByRole('radiogroup', { name: 'Colour' })).toHaveCount(0);

    // Check through the main-process settings read after dropping the first-paint cache.
    await page.evaluate(() => {
      localStorage.removeItem('disnodo.appearance');
    });
    await page.reload();
    await settings.click();
    await page.getByRole('tab', { name: 'Interface' }).click();
    await expect(choice('Threads', 'Off')).toBeChecked();
  } finally {
    await launched.close();
  }
});
