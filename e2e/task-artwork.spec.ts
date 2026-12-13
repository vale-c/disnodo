import { expect, test } from '@playwright/test';
import { choose, launchWorkspace } from './workspace';

test('new task artwork previews immediately, follows the app theme, and persists', async () => {
  const launched = await launchWorkspace({}, { session: false });
  const { window: page, project } = launched;
  try {
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
    const newTask = page.getByRole('button', { name: `New task in ${project.name}` });
    const settings = page.getByRole('button', { name: 'Settings', exact: true });
    const preview = page.locator('[data-artwork-preview] canvas');
    const scene = page.locator('section[aria-label="Terminal"] canvas[data-artwork]');

    await newTask.click();
    await expect(scene).toHaveAttribute('data-artwork', 'unravel');
    await settings.click();
    await page.getByRole('radio', { name: 'Dark', exact: true }).click();
    await page.getByRole('tab', { name: 'Interface' }).click();
    await choose(page, 'New task artwork', 'Orrery');
    await expect(preview).toHaveAttribute('data-artwork', 'orrery');
    await expect(preview).toHaveCSS('opacity', '0.42');
    await choose(page, 'New task artwork', 'Relief');
    await expect(preview).toHaveAttribute('data-artwork', 'relief');
    await expect(scene).toHaveAttribute('data-artwork', 'relief');

    await choose(page, 'New task artwork', 'Off');
    await expect(preview).toHaveCount(0);
    await expect(scene).toHaveCount(0);

    // Check through the main-process settings read after dropping the first-paint cache.
    await page.evaluate(() => {
      localStorage.removeItem('disnodo.appearance');
    });
    await page.reload();
    await settings.click();
    await page.getByRole('tab', { name: 'Interface' }).click();
    await expect(page.getByRole('combobox', { name: 'New task artwork' })).toHaveText('Off');
    await expect(preview).toHaveCount(0);
  } finally {
    await launched.close();
  }
});
