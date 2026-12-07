import { readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { testShellEnv } from './terminal-helpers';
import { launchWorkspace, viteCommand } from './workspace';

// M1 baseline of the window's elements by role and name (commit 5feafe4).
// Re-record only from an M1 build with DISNODO_RECORD_M1=1.
const baseline = join(process.cwd(), 'e2e/fixtures/m1-single-task.aria.txt');

const additions: readonly { readonly line: RegExp; readonly because: string }[] = [];

async function elements(page: Page, volatile: Record<string, string>): Promise<string[]> {
  let snapshot = await page.locator('body').ariaSnapshot();
  for (const [value, name] of Object.entries(volatile)) snapshot = snapshot.replaceAll(value, name);
  return snapshot
    .replaceAll(/localhost:\d+/g, 'localhost:PORT')
    .replaceAll(/ · \d+s/g, ' · Ns')
    .split('\n');
}

test('one workspace with nothing waiting has the elements M1 had', async () => {
  const launched = await launchWorkspace(testShellEnv, {
    repo: { app: true, recipe: { run: viteCommand() } },
    approve: true,
  });
  try {
    const { window: page } = launched;
    await expect(page.getByRole('region', { name: 'Run' })).toContainText(/localhost:\d+/, {
      timeout: 30_000,
    });
    // xterm keeps the screen in a tree of rows with no roles; leave it out.
    await page.locator('[data-testid="terminal"]').evaluateAll((nodes) => {
      for (const node of nodes) node.setAttribute('aria-hidden', 'true');
    });
    const current = await elements(page, { [basename(launched.repo.root)]: 'PROJECT' });

    if (process.env['DISNODO_RECORD_M1'] === '1') {
      await writeFile(baseline, `${current.join('\n')}\n`);
      return;
    }
    const expected = (await readFile(baseline, 'utf8')).trimEnd().split('\n');
    const unnamed = current.filter((line) => !additions.some((added) => added.line.test(line)));
    expect(unnamed).toEqual(expected);
  } finally {
    await launched.close();
  }
});
