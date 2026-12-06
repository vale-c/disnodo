import { expect, type Page } from '@playwright/test';

/** Visible terminal text (xterm's DOM renderer), with non-breaking spaces normalized. */
export async function terminalText(page: Page): Promise<string> {
  const text = await page.locator('.xterm-rows').first().textContent();
  return (text ?? '').replaceAll(' ', ' ');
}

export async function typeInTerminal(page: Page, command: string): Promise<void> {
  await page.locator('[data-testid="terminal"] textarea').focus();
  await page.keyboard.type(command);
  await page.keyboard.press('Enter');
}

/** Waits until the terminal shows `pattern` and returns the first match. */
export async function waitForTerminal(page: Page, pattern: RegExp): Promise<RegExpMatchArray> {
  let match: RegExpMatchArray | null = null;
  await expect
    .poll(async () => (match = (await terminalText(page)).match(pattern)) !== null, {
      message: `terminal never showed ${pattern}`,
    })
    .toBe(true);
  return match!;
}

export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
