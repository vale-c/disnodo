import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';

/** Environment for a deterministic shell that reads no dotfiles and keeps no history. */
export const testShellEnv = {
  SHELL: join(process.cwd(), 'e2e/fixtures/test-shell.sh'),
  HISTFILE: '/dev/null',
};

/** Visible terminal text (xterm's DOM renderer), with non-breaking spaces normalized. */
export async function terminalText(page: Page): Promise<string> {
  const text = await page.locator('[data-testid="terminal"]:visible .xterm-rows').textContent();
  return (text ?? '').replaceAll(' ', ' ');
}

/**
 * A point inside `text` where the visible terminal shows it last: where a command printed it,
 * not where it was typed. `row` is the height of one row there.
 */
export async function pointIn(
  page: Page,
  text: string,
): Promise<{ x: number; y: number; row: number }> {
  const at = await page.evaluate((needle) => {
    const terminal = [...document.querySelectorAll<HTMLElement>('[data-testid="terminal"]')].find(
      (candidate) => candidate.offsetParent !== null,
    );
    const rows = [...(terminal?.querySelectorAll('.xterm-rows > div') ?? [])];
    // The renderer writes a space as a non-breaking one.
    const shown = (candidate: Element) => candidate.textContent.replaceAll('\u00a0', ' ');
    const row = rows.findLast((candidate) => shown(candidate).includes(needle));
    const measure = terminal?.querySelector('.xterm-char-measure-element');
    if (!row || !measure) return null;
    const box = row.getBoundingClientRect();
    // xterm measures one cell on a run of 32 characters.
    const cell = measure.getBoundingClientRect().width / 32;
    const column = shown(row).indexOf(needle);
    return { x: box.left + (column + 2.5) * cell, y: box.top + box.height / 2, row: box.height };
  }, text);
  if (!at) throw new Error(`the terminal does not show ${text}`);
  return at;
}

/** Types into the visible terminal and presses Enter. */
export async function typeInTerminal(page: Page, command: string): Promise<void> {
  await page.locator('[data-testid="terminal"]:visible textarea').focus();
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

/**
 * Ends every session before the window closes. An agent still running would make
 * closing ask to confirm, and that question would hide why a test failed.
 */
export async function killSessions(page: Page | undefined): Promise<void> {
  await page
    ?.evaluate(async () => {
      const running = async () =>
        (await window.disnodo.terminal.list()).filter(({ status }) => status.kind === 'running');
      for (const { id } of await running()) await window.disnodo.terminal.kill(id);
      // `kill` sends the signal and returns. Until the shell is gone its job still counts as running.
      const deadline = Date.now() + 5_000;
      while ((await running()).length > 0 && Date.now() < deadline)
        await new Promise((resolve) => setTimeout(resolve, 20));
    })
    .catch(() => undefined);
}

export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
