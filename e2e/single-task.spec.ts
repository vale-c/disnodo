import { readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { testShellEnv } from './terminal-helpers';
import { launchWorkspace, viteCommand } from './workspace';

// One workspace, one shell, a running page and nothing waiting: the window a
// developer with a single task sees. M2 adds attention for parallel work, and
// this case must not pay for it. The baseline is the window's elements by role
// and name as M1 shipped them (commit 5feafe4). Rewrite it only to record M1
// again from an M1 build: DISNODO_RECORD_M1=1.
const baseline = join(process.cwd(), 'e2e/fixtures/m1-single-task.aria.txt');

/** Lines M2 adds on purpose. Each entry names its change. */
const additions: readonly { readonly line: RegExp; readonly because: string }[] = [];

/** The terminal's own text is the program's output, not the window's elements. */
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
