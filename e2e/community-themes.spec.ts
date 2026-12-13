import { expect, test } from '@playwright/test';
import { ipc } from '../src/shared/ipc';
import type { ThemeFile } from '../src/shared/theme-file';
import { sameState } from './launch';

const light: ThemeFile = {
  name: 'Paper Light',
  type: 'light',
  colors: { 'editor.background': '#f0e2d0', 'terminal.background': '#fff7ed' },
};

const dark: ThemeFile = {
  name: 'Paper Dark',
  type: 'dark',
  colors: { 'editor.background': '#242c30', 'terminal.background': '#1b2428' },
};

test('community themes recover from search and download errors and save as local themes', async () => {
  const state = sameState({}, { userDataDir: test.info().outputPath('profile') });
  try {
    const { window: page, app } = await state.launch();
    await app.evaluate(
      ({ ipcMain }, { search, load, themes }) => {
        let searches = 0;
        let loads = 0;
        ipcMain.removeHandler(search);
        ipcMain.handle(search, (_, [query]: [string]) => {
          searches += 1;
          if (searches === 1) return { ok: false, error: 'Search unavailable' };
          const pack = { namespace: 'publisher', name: 'paper', title: 'Paper Colours' };
          return { ok: true, value: query === 'paper' ? [pack] : [] };
        });
        ipcMain.removeHandler(load);
        ipcMain.handle(load, (_, [namespace, name]: [string, string]) => {
          if (namespace !== 'publisher' || name !== 'paper')
            return { ok: false, error: 'Unexpected theme pack' };
          loads += 1;
          if (loads === 1) return { ok: false, error: 'Download unavailable' };
          return { ok: true, value: { themes, skipped: 0 } };
        });
      },
      {
        search: ipc.settings.searchThemes.channel,
        load: ipc.settings.loadThemePack.channel,
        themes: [light, dark],
      },
    );

    const settings = page.getByRole('button', { name: 'Settings', exact: true });
    const root = page.locator('html');
    await settings.click();
    await page.getByRole('radio', { name: 'Dark', exact: true }).click();
    await page.getByRole('button', { name: 'Browse themes' }).click();
    await expect(page.getByRole('list', { name: 'Featured packs' })).toBeVisible();
    const search = page.getByRole('searchbox', { name: 'Search community themes' });
    await expect(search).toBeFocused();
    await page.getByRole('button', { name: 'Back to library' }).press('Enter');
    const browse = page.getByRole('button', { name: 'Browse themes' });
    await expect(browse).toBeFocused();
    await browse.press('Enter');
    await expect(search).toBeFocused();
    await search.fill('paper');
    await expect(page.getByRole('alert')).toHaveText('Search unavailable');
    await page.getByRole('button', { name: 'Try again' }).click();
    const paper = page.getByRole('button', { name: /Paper Colours/ });
    await paper.click();
    await expect(page.getByRole('alert')).toHaveText('Download unavailable');
    await page.getByRole('button', { name: 'Try again' }).click();

    const lightVariant = page.getByRole('button', { name: 'Paper Light Light' });
    await lightVariant.click();
    await expect(page.getByRole('heading', { name: 'Paper Light' })).toBeFocused();
    await expect(root).toHaveAttribute('data-scheme', 'light');
    await expect(root).toHaveCSS('--terminal-background', '#fff7ed');
    await page.getByRole('button', { name: 'Cancel preview' }).click();
    await expect(lightVariant).toBeFocused();
    await expect(root).toHaveAttribute('data-scheme', 'dark');
    await expect(root).toHaveCSS('--surface-work', '#0b0c10');
    expect(
      (await page.evaluate(() => window.disnodo.settings.get())).appearance.themeLibrary,
    ).toEqual([]);

    await page.getByRole('button', { name: 'Community themes', exact: true }).press('Enter');
    await expect(paper).toBeFocused();
    await paper.press('Enter');
    await page.getByRole('button', { name: 'Paper Dark Dark' }).click();
    await page.getByRole('button', { name: 'Edit theme JSON' }).click();
    const source = page.getByLabel('Theme JSON');
    await expect(source).toBeFocused();
    await source.fill((await source.inputValue()).replace('#242c30', '#253038'));
    await page.getByRole('button', { name: 'Preview theme' }).click();
    await expect(root).toHaveCSS('--surface-work', '#253038');
    await page.getByRole('button', { name: 'Save & apply' }).click();
    await expect(
      page.getByRole('group', { name: 'Theme library' }).getByText(dark.name),
    ).toBeVisible();
    await page.evaluate(() => {
      localStorage.removeItem('disnodo.appearance');
    });
    await app.close();

    const { window: restarted } = await state.launch();
    await expect(restarted.locator('html')).toHaveCSS('--surface-work', '#253038');
    expect(
      (await restarted.evaluate(() => window.disnodo.settings.get())).appearance.themeLibrary.map(
        ({ file }) => file,
      ),
    ).toEqual([{ ...dark, colors: { ...dark.colors, 'editor.background': '#253038' } }]);
  } finally {
    await state.dispose();
  }
});
