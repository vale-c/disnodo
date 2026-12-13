import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, test, type Page } from '@playwright/test';
import { launchApp, sameState } from './launch';
import { typeInTerminal } from './ui';
import { choose, launchWorkspace } from './workspace';

async function renderedFonts(page: Page, selector: string) {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const { root } = await cdp.send('DOM.getDocument');
    const { nodeId } = await cdp.send('DOM.querySelector', {
      nodeId: root.nodeId,
      selector,
    });
    if (!nodeId) return [];
    const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
    return fonts.map(({ familyName, isCustomFont }) => ({ familyName, isCustomFont }));
  } catch (error) {
    // xterm replaces spans while it repaints. The poll reads the next frame.
    if (error instanceof Error && error.message.includes('Could not find node')) return [];
    throw error;
  } finally {
    await cdp.detach();
  }
}

const firstTerminalGlyph = '.xterm-rows > div:first-child > span';

test('keyboard navigation switches Settings sections and abandons an unsaved theme', async () => {
  const launched = await launchApp();
  const { app, window: page } = launched;
  try {
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]!.setContentSize(760, 480);
    });
    const settings = page.getByRole('button', { name: 'Settings', exact: true });
    const closeSettings = page.getByRole('button', { name: 'Close settings' });
    const appearance = page.getByRole('tab', { name: 'Appearance' });
    const themes = page.getByRole('tab', { name: 'Themes' });
    const root = page.locator('html');

    await settings.focus();
    await page.keyboard.press('Enter');
    await expect(closeSettings).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(appearance).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('tabpanel', { name: 'Agents' })).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('tabpanel', { name: 'Notifications' })).toBeVisible();
    await page.keyboard.press('End');
    await expect(page.getByRole('tabpanel', { name: 'About' })).toBeVisible();
    await page.keyboard.press('Home');
    await expect(appearance).toBeFocused();

    const system = page.getByRole('radio', { name: 'System', exact: true });
    await system.focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('radio', { name: 'Light', exact: true })).toBeChecked();
    await expect(root).toHaveAttribute('data-scheme', 'light');

    await page.getByRole('button', { name: 'Flexoki', exact: true }).press('Enter');
    await expect(root).toHaveAttribute('data-theme-preview', '');
    await expect(page.getByRole('button', { name: 'Apply theme' })).toBeInViewport();
    await themes.focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('tabpanel', { name: 'Interface' })).toBeVisible();
    await expect(root).not.toHaveAttribute('data-theme-preview');
    await expect(root).toHaveAttribute('data-scheme', 'light');

    await page.keyboard.press('Escape');
    await expect(settings).toBeFocused();
  } finally {
    await launched.close();
  }
});

test('retired bundled choices fall back to Disnodo and imported themes survive restart', async () => {
  const state = sameState();
  const openSettings = (page: Page) =>
    page.getByRole('button', { name: 'Settings', exact: true }).click();
  const libraryNames = (page: Page) =>
    page.getByRole('group', { name: 'Theme library' }).getByRole('button');
  const mode = (page: Page, name: string) => page.getByRole('radio', { name, exact: true }).click();

  try {
    const first = await state.launch();
    await openSettings(first.window);
    await mode(first.window, 'Dark');
    await expect(libraryNames(first.window)).toHaveText(['Disnodo', 'Night Owl', 'Gruvbox']);
    await first.window.getByRole('button', { name: 'Night Owl', exact: true }).click();
    await expect(first.window.locator('html')).toHaveCSS('--surface-work', '#011627');
    await mode(first.window, 'Light');
    await expect(libraryNames(first.window)).toHaveText(['Disnodo', 'Flexoki']);
    await expect(first.window.getByRole('heading', { name: 'Disnodo', exact: true })).toBeVisible();
    await expect(first.window.locator('html')).not.toHaveAttribute('data-theme-preview');
    await first.close();
    const db = new DatabaseSync(join(first.userDataDir, 'state.db'));
    try {
      const store = db.prepare('INSERT OR REPLACE INTO preferences (key, value) VALUES (?, ?)');
      store.run('theme', 'dark');
      store.run(
        'appearance',
        JSON.stringify({
          darkTheme: 'catppuccin',
          lightTheme: 'gruvbox',
          themeLibrary: [
            {
              id: 'custom-c25f31fd-6e86-43ba-9de7-edec36ed440f',
              file: {
                name: 'Catppuccin copy',
                type: 'dark',
                colors: { 'editor.background': '#1e1e2e' },
              },
            },
          ],
        }),
      );
    } finally {
      db.close();
    }

    const { window: page } = await state.launch();
    await expect(page.locator('html')).toHaveCSS('--surface-work', '#111116');
    await openSettings(page);
    await expect(libraryNames(page)).toHaveText([
      'Disnodo',
      'Night Owl',
      'Gruvbox',
      'Catppuccin copy',
    ]);
    await mode(page, 'Light');
    await expect(page.locator('html')).toHaveCSS('--surface-work', '#eeeef2');
    await expect(libraryNames(page)).toHaveText(['Disnodo', 'Flexoki', 'Catppuccin copy']);
    await mode(page, 'Dark');
    await page.getByRole('button', { name: 'Catppuccin copy', exact: true }).click();
    await expect(page.locator('html')).toHaveCSS('--surface-work', '#1e1e2e');
  } finally {
    await state.dispose();
  }
});

test('interface fonts change Settings live with no running terminal', async () => {
  const launched = await launchWorkspace({}, { session: false });
  const { window: page } = launched;
  try {
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('tab', { name: 'Interface' }).click();
    const heading = '[role="tabpanel"] h2';
    await expect
      .poll(() => renderedFonts(page, heading))
      .toEqual([{ familyName: 'Inter', isCustomFont: true }]);

    for (const label of ['Atkinson Hyperlegible Next', 'Source Sans 3', 'Nunito Sans', 'Lora']) {
      await choose(page, 'Interface font', label);
      await expect
        .poll(() => renderedFonts(page, heading))
        .toEqual([
          {
            familyName: expect.stringMatching(new RegExp(`^${label}(?:$| )`)) as unknown as string,
            isCustomFont: true,
          },
        ]);
    }
  } finally {
    await launched.close();
  }
});

test('an open terminal renders the selected bundled font, including extended Cyrillic', async () => {
  const launched = await launchWorkspace();
  const { window: page } = launched;
  const firstLine = page.locator('.xterm-rows > div').first();
  try {
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('tab', { name: 'Interface' }).click();
    await choose(page, 'Code font', 'IBM Plex Mono');
    await page.keyboard.press('Escape');
    // Clear the visible screen and write a marker to its first line.
    await typeInTerminal(page, "printf '\\033[2J\\033[HgW01\\033[3;1H'");
    await expect(firstLine).toHaveText('gW01');
    await expect
      .poll(() => renderedFonts(page, firstTerminalGlyph))
      .toEqual([{ familyName: 'IBM Plex Mono', isCustomFont: true }]);

    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('tab', { name: 'Interface' }).click();
    await choose(page, 'Code font', 'JetBrains Mono');
    await page.keyboard.press('Escape');
    await expect
      .poll(() => renderedFonts(page, firstTerminalGlyph))
      .toEqual([{ familyName: 'JetBrains Mono', isCustomFont: true }]);

    // U+04E8 is in JetBrains Mono's Cyrillic Extended subset.
    await typeInTerminal(page, "printf '\\033[2J\\033[H\\323\\250\\033[3;1H'");
    await expect(firstLine).toHaveText('Ө');
    await expect
      .poll(() => renderedFonts(page, firstTerminalGlyph))
      .toEqual([{ familyName: 'JetBrains Mono', isCustomFont: true }]);
  } finally {
    await launched.close();
  }
});

test('an open terminal measures IBM Plex Sans after its delayed face loads', async () => {
  const launched = await launchWorkspace();
  const { app, window: page } = launched;
  const gate = await app.evaluateHandle(({ session }) => {
    const requests: (() => void)[] = [];
    session.defaultSession.webRequest.onBeforeRequest(
      { urls: ['app://disnodo/assets/ibm-plex-sans-latin-wght-normal-*.woff2'] },
      (_details, respond) => {
        requests.push(() => {
          respond({});
        });
      },
    );
    return {
      requested: () => requests.length > 0,
      release: () => {
        session.defaultSession.webRequest.onBeforeRequest(null);
        for (const resume of requests.splice(0)) resume();
      },
    };
  });
  const firstLine = page.locator('.xterm-rows > div').first();
  try {
    await typeInTerminal(page, "printf '\\033[2J\\033[HgW01\\033[3;1H'");
    await expect(firstLine).toHaveText('gW01');
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('tab', { name: 'Interface' }).click();
    await choose(page, 'Code font', 'Other installed font…');
    const custom = page.getByRole('textbox', { name: 'Code font, an installed family' });
    await custom.fill('IBM Plex Sans Variable');
    await custom.press('Enter');
    await expect.poll(() => gate.evaluate((gate) => gate.requested())).toBe(true);
    await gate.evaluate((gate) => {
      gate.release();
    });
    await page.keyboard.press('Escape');
    await expect(firstLine).toHaveText('gW01');
    await expect
      .poll(() => renderedFonts(page, firstTerminalGlyph))
      .toEqual([{ familyName: 'IBM Plex Sans', isCustomFont: true }]);
    await expect
      .poll(() =>
        firstLine.evaluate(async (line) => {
          const [terminal] = await window.disnodo.terminal.list();
          const canvas = new OffscreenCanvas(1, 1).getContext('2d')!;
          canvas.font = '13px "IBM Plex Sans Variable"';
          const glyphWidth = canvas.measureText('W').width;
          const cellWidth = line.getBoundingClientRect().width / terminal!.size.cols;
          return Math.abs(cellWidth - glyphWidth);
        }),
      )
      .toBeLessThan(0.1);
  } finally {
    await gate.evaluate((gate) => {
      gate.release();
    });
    await launched.close();
  }
});
