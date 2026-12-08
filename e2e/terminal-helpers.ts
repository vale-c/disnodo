import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';

/** Environment for a deterministic shell that reads no dotfiles and keeps no history. */
export const testShellEnv = {
  SHELL: join(process.cwd(), 'e2e/fixtures/test-shell.sh'),
  HISTFILE: '/dev/null',
  // macOS's bash prints a notice about zsh at every start.
  BASH_SILENCE_DEPRECATION_WARNING: '1',
};

/** Visible terminal text (xterm's DOM renderer), with non-breaking spaces normalized. */
export async function terminalText(page: Page): Promise<string> {
  const text = await page.locator('[data-testid="terminal"]:visible .xterm-rows').textContent();
  return (text ?? '').replaceAll(' ', ' ');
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
