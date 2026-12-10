import { execFileSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { chords } from './keys';
import { isProcessAlive } from './processes';
import { listSessions } from './ui';
import { launchWorkspace } from './workspace';

test('a session’s work goes to another agent as the note the developer edited, and the session stays', async () => {
  const launched = await launchWorkspace({}, { session: 'Claude Code' });
  try {
    const { window, worktree, shim } = launched;
    await writeFile(join(worktree, 'parser.ts'), 'export const parse = 1;\n');
    const git = (...args: string[]) =>
      execFileSync(
        'git',
        ['-c', 'user.name=E2E', '-c', 'user.email=e2e@disnodo.invalid', ...args],
        {
          cwd: worktree,
          stdio: 'ignore',
        },
      );
    git('add', '-A');
    git('commit', '-q', '-m', 'Add the parser');
    const [original] = await listSessions(window);
    if (original?.status.kind !== 'running') throw new Error('Claude Code is not running');
    const composer = window.getByRole('dialog', { name: /Hand off/ });
    const note = composer.getByRole('textbox', { name: 'Handoff note' });
    const terminalFocused = window.locator('[data-testid="terminal"]:visible textarea');

    // From the palette, and Esc leaves everything as it was.
    await window.keyboard.press(chords.palette);
    await window.keyboard.type('Hand off');
    await window.keyboard.press('Enter');
    await expect(note).toHaveValue(/Handoff/);
    await window.keyboard.press('Escape');
    await expect(composer).toBeHidden();
    expect((await listSessions(window)).map((s) => s.agent)).toEqual(['claude']);
    expect(await shim.codexRuns()).toEqual([]);
    await expect(terminalFocused).toBeFocused();

    await window
      .getByRole('list', { name: 'Fixture work sessions' })
      .getByRole('button', { name: `running ${original.title}`, exact: true })
      .click({ button: 'right' });
    await window.getByRole('menuitem', { name: 'Hand off to…' }).click();
    // Another provider is offered first, and holds the keyboard.
    await expect(composer.getByRole('radio', { name: 'Codex' })).toBeChecked();
    await expect(composer.getByRole('radio', { name: 'Codex' })).toBeFocused();
    await expect(note).toHaveValue(/^Handoff from Claude Code/);
    const prefilled = await note.inputValue();
    expect(prefilled).toMatch(/- Branch: \S+, from main/);
    expect(prefilled).toMatch(/- Commits since main: 1\n {2}- [0-9a-f]+ Add the parser/);
    expect(prefilled).toContain('  - parser.ts (added) +1 -0');

    const edited = prefilled.replace(
      '## Objective\n',
      '## Objective\nFinish the parser; keep its API.\n',
    );
    await note.fill(edited);
    await note.press('Enter');
    await expect(composer).toBeHidden();

    // The receiving agent got exactly the edited note as its first prompt.
    await expect
      .poll(async () => (await shim.codexRuns()).map((run) => run.at(-1)))
      .toEqual([edited]);
    // The original session runs on, beside the new one, which has the keyboard.
    await expect
      .poll(async () => (await listSessions(window)).map((s) => [s.agent, s.status.kind]))
      .toEqual([
        ['claude', 'running'],
        ['codex', 'running'],
      ]);
    expect(isProcessAlive(original.status.pid)).toBe(true);
    await expect(terminalFocused).toBeFocused();
  } finally {
    await launched.close();
  }
});
