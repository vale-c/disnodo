import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { addAccount, closeSettings } from './accounts';
import { accountCommands } from './agent-shim';
import { chords } from './keys';
import { choose, launchWorkspace } from './workspace';

test('the composer keeps its shape with a long account, in any window and font', async () => {
  const home = await mkdtemp(join(tmpdir(), 'disnodo-cli-'));
  await writeFile(join(home, 'credential'), 'me@example.test');
  const launched = await launchWorkspace(
    { CLAUDE_CONFIG_DIR: home, ANTHROPIC_API_KEY: '' },
    { session: false, agents: { commands: accountCommands } },
  );
  const { window: page, app } = launched;
  const resize = (width: number) =>
    app.evaluate(({ BrowserWindow }, size) => {
      BrowserWindow.getAllWindows()[0]?.setContentSize(size, 700);
    }, width);
  try {
    await addAccount(
      page,
      'Claude Code',
      'a.very.long.name.for.an.account@engineering.example.test',
    );
    await closeSettings(page);
    await page.keyboard.press(chords.newTask);
    const form = page.getByRole('form', { name: 'New task' });
    await form.getByRole('combobox', { name: 'Claude Code account' }).click();
    await page.getByRole('option', { name: /^a\.very\.long/ }).click();
    await choose(page, 'Claude Code effort', 'Extra high');
    const start = form.getByRole('button', { name: 'Start task' });
    const tops = async () => {
      const bar = form.getByRole('combobox', { name: /^Agent$|^Claude Code/ });
      const boxes = await Promise.all((await bar.all()).map((each) => each.boundingBox()));
      return [...new Set(boxes.map((box) => Math.round(box?.y ?? 0)))];
    };
    const startTop = async () => Math.round((await start.boundingBox())?.y ?? 0);

    await resize(1280);
    await expect.poll(tops).toEqual([await startTop()]);
    await page.evaluate(() =>
      window.disnodo.settings.set({ appearance: { uiFont: 'JetBrains Mono', uiSize: 16 } }),
    );
    await resize(760);
    await page.reload();
    await page.keyboard.press(chords.newTask);
    await expect(start).toHaveCSS('font-size', '16px');
    await expect.poll(async () => (await tops()).at(-1) === (await startTop())).toBe(true);
    await expect(start).toBeInViewport({ ratio: 1 });
  } finally {
    await launched.close();
    await rm(home, { recursive: true, force: true });
  }
});
