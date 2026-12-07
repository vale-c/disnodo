import { expect, type Locator, type Page } from '@playwright/test';
import type { TerminalSessionInfo } from '../src/shared/terminal';
import { waitForTerminal } from './terminal-helpers';
import { openTerminal } from './workspace';

export const tree = (page: Page) => page.getByRole('navigation', { name: 'Workspaces' });
/** A workspace's row button is the first thing in its list item. A session's sits in the item itself. */
export const workspaceRows = 'li > div > button:first-child';
export const rowOf = (page: Page, name: string): Locator =>
  tree(page)
    .locator(workspaceRows)
    .filter({ has: page.getByText(name, { exact: true }) });

export async function reading(row: Locator, name: string): Promise<string> {
  const text = await row.evaluate((button) => button.textContent);
  expect(text.startsWith(name)).toBe(true);
  return text.slice(name.length);
}

export const listSessions = (page: Page): Promise<TerminalSessionInfo[]> =>
  page.evaluate(() => window.disnodo.terminal.list());

export const paletteChord = process.platform === 'darwin' ? 'Meta+k' : 'Control+Shift+p';

/** Runs the first command the palette offers for `query`, which must read as `expected`. */
export async function runFromPalette(page: Page, query: string, expected: RegExp): Promise<void> {
  await page.keyboard.press(paletteChord);
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(palette.getByRole('combobox')).toBeFocused();
  await page.keyboard.type(query);
  await expect(palette.getByRole('option').first()).toContainText(expected);
  await page.keyboard.press('Enter');
  await expect(palette).toBeHidden();
}

export async function startSession(page: Page, name: string, choice: 'Claude Code' | 'Terminal') {
  await rowOf(page, name).click();
  await openTerminal(page, choice);
  await waitForTerminal(page, choice === 'Terminal' ? /\$/ : /status protocol supported/);
}
