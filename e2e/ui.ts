import { expect, type Locator, type Page } from '@playwright/test';
import type { TerminalSessionInfo } from '../src/shared/terminal';
import { chords } from './keys';

export async function openTerminal(page: Page, choice = 'Terminal'): Promise<void> {
  await page
    .getByRole('group', { name: /^Start an agent or a terminal/ })
    .getByRole('button', { name: new RegExp(`^${choice}`) })
    .click();
  await page.locator('[data-testid="terminal"]:visible textarea').waitFor();
}

export async function terminalText(page: Page): Promise<string> {
  const text = await page.locator('[data-testid="terminal"]:visible .xterm-rows').textContent();
  return (text ?? '').replaceAll(' ', ' ');
}

export async function typeInTerminal(page: Page, command: string): Promise<void> {
  await page.locator('[data-testid="terminal"]:visible textarea').focus();
  await page.keyboard.type(command);
  await page.keyboard.press('Enter');
}

export async function waitForTerminal(page: Page, pattern: RegExp): Promise<RegExpMatchArray> {
  let match: RegExpMatchArray | null = null;
  await expect
    .poll(async () => (match = (await terminalText(page)).match(pattern)) !== null, {
      message: `terminal never showed ${pattern}`,
    })
    .toBe(true);
  return match!;
}

export const tree = (page: Page) => page.getByRole('navigation', { name: 'Tasks' });
// A workspace's row button is the first thing in its list item; a session's sits in the item.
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

/** The dock starts closed: this opens it, then shows the tab. */
export async function openDockTab(
  page: Page,
  name: 'Changes' | 'Files' | 'Browser' | 'Terminal',
): Promise<Locator> {
  const tab = page.getByRole('tab', { name: new RegExp(`^${name}`) });
  // A closed dock's tabs stay in the page; the header's button tells whether it is closed.
  await tab.waitFor({ state: 'attached' });
  const show = page.getByRole('button', { name: /^Show dock/ });
  if (await show.isVisible()) await show.click();
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  return tab;
}

export const listSessions = (page: Page): Promise<TerminalSessionInfo[]> =>
  page.evaluate(() => window.disnodo.terminal.list());

export async function runFromPalette(page: Page, query: string, expected: RegExp): Promise<void> {
  await page.keyboard.press(chords.palette);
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
