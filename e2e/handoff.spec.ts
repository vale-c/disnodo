import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { createAgentShim } from './agent-shim';
import { launchApp, type LaunchedApp } from './launch';
import { listSessions, rowOf } from './sidebar-helpers';
import { isProcessAlive, killSessions, waitForTerminal } from './terminal-helpers';
import { addProject, createRepo, createWorkspace, openTerminal } from './workspace';

test('a session’s work goes to another agent as the note the developer edited, and the session stays', async () => {
  const shim = await createAgentShim();
  const repo = await createRepo();
  const scratch = await mkdtemp(join(tmpdir(), 'disnodo-handoff-'));
  const log = join(scratch, 'args.jsonl');
  const env = { ...shim.env, CODEX_HOME: join(scratch, 'codex-home'), CODEX_ARGS_LOG: log };
  let app: LaunchedApp | undefined;
  try {
    app = await launchApp(env);
    const { window } = app;
    const project = await addProject(app, repo.root);
    const workspace = await createWorkspace(window, project, 'Parser work');
    const worktree = workspace.path;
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

    await rowOf(window, 'Parser work').click();
    await openTerminal(window, 'Claude Code');
    await waitForTerminal(window, /status protocol supported/);
    const [original] = await listSessions(window);
    if (original?.status.kind !== 'running')
      throw new Error('the Claude Code session is not running');

    // The session's own menu offers it.
    await window
      .getByRole('list', { name: 'Parser work sessions' })
      .getByRole('button', { name: `running ${original.title}`, exact: true })
      .click({ button: 'right' });
    await window.getByRole('menuitem', { name: 'Hand off to…' }).click();

    const composer = window.getByRole('dialog', { name: /Hand off/ });
    // Another provider is offered first, and holds the keyboard.
    await expect(composer.getByRole('radio', { name: 'Codex' })).toBeChecked();
    await expect(composer.getByRole('radio', { name: 'Codex' })).toBeFocused();
    const note = composer.getByRole('textbox', { name: 'Handoff note' });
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
      .poll(async () => (await readFile(log, 'utf8').catch(() => '')).trim())
      .not.toBe('');
    const runs = (await readFile(log, 'utf8'))
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as string[]);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.at(-1)).toBe(edited);

    // The original session is still there, untouched and running, beside the new one, which
    // has the keyboard.
    await expect
      .poll(async () => (await listSessions(window)).map((s) => [s.agent, s.status.kind]))
      .toEqual([
        ['claude', 'running'],
        ['codex', 'running'],
      ]);
    expect(isProcessAlive(original.status.pid)).toBe(true);
    await expect(window.locator('[data-testid="terminal"]:visible textarea')).toBeFocused();
  } finally {
    await killSessions(app?.window).catch(() => undefined);
    await app?.close().catch(() => undefined);
    await rm(scratch, { recursive: true, force: true });
    await shim.remove();
    await repo.remove();
  }
});

test('Esc leaves everything as it was', async () => {
  const shim = await createAgentShim();
  const repo = await createRepo();
  const scratch = await mkdtemp(join(tmpdir(), 'disnodo-handoff-'));
  const log = join(scratch, 'args.jsonl');
  const env = { ...shim.env, CODEX_HOME: join(scratch, 'codex-home'), CODEX_ARGS_LOG: log };
  let app: LaunchedApp | undefined;
  try {
    app = await launchApp(env);
    const { window } = app;
    const project = await addProject(app, repo.root);
    await createWorkspace(window, project, 'Quiet work');
    await rowOf(window, 'Quiet work').click();
    await openTerminal(window, 'Claude Code');
    await waitForTerminal(window, /status protocol supported/);

    // The palette offers it under the same name.
    await window.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+Shift+p');
    await window.keyboard.type('Hand off');
    await window.keyboard.press('Enter');
    const composer = window.getByRole('dialog', { name: /Hand off/ });
    await expect(composer.getByRole('textbox', { name: 'Handoff note' })).toHaveValue(/Handoff/);
    await window.keyboard.press('Escape');
    await expect(composer).toBeHidden();

    expect((await listSessions(window)).map((s) => s.agent)).toEqual(['claude']);
    expect(await readFile(log, 'utf8').catch(() => '')).toBe('');
    await expect(window.locator('[data-testid="terminal"]:visible textarea')).toBeFocused();
  } finally {
    await killSessions(app?.window).catch(() => undefined);
    await app?.close().catch(() => undefined);
    await rm(scratch, { recursive: true, force: true });
    await shim.remove();
    await repo.remove();
  }
});
