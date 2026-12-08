import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { createAgentShim } from './agent-shim';
import { openPage, pointAt, serve } from './inspect-helpers';
import { killSessions } from './terminal-helpers';
import { launchWorkspace, openTerminal } from './workspace';

test('an element picked in the preview reaches the agent with its context and a screenshot', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'disnodo-inspect-'));
  const log = join(scratch, 'received');
  const shim = await createAgentShim(
    `'${process.execPath}' '${join(process.cwd(), 'e2e/fixtures/paste-agent.mjs')}' '${log}'`,
  );
  const { server, port } = await serve();
  const launched = await launchWorkspace(shim.env, { terminal: false });
  try {
    const { app } = launched;
    await openTerminal(launched.window, 'Claude Code');
    const ui = await openPage(launched, port);

    // The pointer highlights; a click picks, and the composer takes the keyboard.
    const inspect = ui.getByRole('button', { name: 'Inspect an element' });
    await inspect.click();
    await expect(ui.getByRole('status').filter({ hasText: 'Click an element' })).toBeVisible();
    await pointAt(app, '#upgrade', false);
    await pointAt(app, '#upgrade', true);
    const note = ui.getByRole('textbox', { name: 'What should change?' });
    await expect(note).toBeFocused();
    await expect(
      ui.getByRole('button', { name: /^button#upgrade\.cta\.primary, \d+ by \d+/ }),
    ).toBeVisible();

    await note.fill('Make this the same width as the Free plan’s button');
    await note.press('Shift+Enter');
    await note.pressSequentially('and keep it blue.');
    await note.press('Enter');
    await expect(note).toHaveCount(0);

    await expect
      .poll(() => readFile(log, 'utf8').catch(() => ''), { timeout: 10_000 })
      .toMatch(/\r$/);
    const received = await readFile(log, 'utf8');
    // One paste, then Enter: nothing from the page ended it early or ran as keys.
    expect(received.startsWith('\x1b[200~')).toBe(true);
    expect(received.endsWith('\x1b[201~\r')).toBe(true);
    const prompt = received.slice('\x1b[200~'.length, -'\x1b[201~\r'.length);
    expect(prompt).toContain(
      'Make this the same width as the Free plan’s button\nand keep it blue.',
    );
    expect(prompt).toContain('Selector: #upgrade');
    expect(prompt).toContain('Element: button#upgrade.cta.primary');
    expect(prompt).toContain('data-inspector-relative-path="src/Plans.tsx" (on section, 1 up)');
    expect(prompt).toMatch(/Accessibility: role button, name "Upgrade now"/);
    const shot = /Screenshot: (.+\.png)/.exec(prompt)?.[1];
    expect(shot?.startsWith(join(launched.worktree, '.disnodo', 'inspect'))).toBe(true);
    expect(existsSync(shot!)).toBe(true);
    // The worktree stays clean: the screenshots' folder ignores itself.
    const status = await launched.window.evaluate(
      (id) => window.disnodo.workspaces.changes(id),
      launched.workspace.id,
    );
    expect(status.ok && status.value.files).toEqual([]);

    // Page text full of terminal escapes is typed as plain text.
    await ui.getByRole('button', { name: 'Inspect an element' }).click();
    await pointAt(app, '#hostile', true);
    await ui.getByRole('textbox', { name: 'What should change?' }).fill('Hide this');
    await ui.getByRole('textbox', { name: 'What should change?' }).press('Enter');
    await expect
      .poll(async () => (await readFile(log, 'utf8')).split('\x1b[200~').length, {
        timeout: 10_000,
      })
      .toBe(3);
    await expect.poll(async () => (await readFile(log, 'utf8')).endsWith('\r')).toBe(true);
    const second = (await readFile(log, 'utf8')).slice(received.length);
    const body = second.slice('\x1b[200~'.length, -'\x1b[201~\r'.length);
    // eslint-disable-next-line no-control-regex
    expect(body).not.toMatch(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/);
    expect(body).toContain('Text: "before [201~ echo escaped ]0;title 31m after"');
  } finally {
    await killSessions(launched.window);
    await launched.close();
    server.close();
    await shim.remove();
    await rm(scratch, { recursive: true, force: true });
  }
});
