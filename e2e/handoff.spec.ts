import { appendFile, glob, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { listSessions, rowOf, runFromPalette } from './ui';
import { launchWorkspace } from './workspace';

const jsonl = (records: object[]) => records.map((entry) => JSON.stringify(entry) + '\n').join('');

test('a developer hands off saved conversation text to a new agent in the same task', async () => {
  const config = test.info().outputPath('claude-config');
  const launched = await launchWorkspace({ CLAUDE_CONFIG_DIR: config }, { session: 'Claude Code' });
  try {
    const { window, workspace, shim } = launched;
    const [claude] = await listSessions(window);
    if (!claude?.resumeId) throw new Error('The Claude Code session has no id');
    const row = rowOf(window, workspace.name);
    const dialog = window.getByRole('dialog', { name: /^Hand off from/ });
    const note = dialog.getByRole('textbox', { name: 'Handoff note' });
    const terminal = window.locator('[data-testid="terminal"]:visible textarea');

    await runFromPalette(window, 'Hand off', /Hand off to/);
    await expect(dialog.getByRole('alert')).toHaveText(
      'No saved messages were found for this conversation.',
    );
    await window.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(terminal).toBeFocused();
    expect(await shim.codexRuns()).toEqual([]);

    const dir = join(config, 'projects', claude.cwd.replace(/[^a-z0-9]/gi, '-'));
    await mkdir(dir, { recursive: true });
    const entry = { cwd: claude.cwd, sessionId: claude.resumeId };
    const request = 'Add a parser for TOML configuration files. Keep the public API stable.';
    const progress = 'The parser is in place. The next step is to cover invalid input.';
    await writeFile(
      join(dir, `${claude.resumeId}.jsonl`),
      jsonl([
        { ...entry, type: 'user', message: { content: request } },
        {
          ...entry,
          type: 'assistant',
          message: {
            content: [
              { type: 'thinking', thinking: 'Private reasoning' },
              { type: 'text', text: progress },
            ],
          },
        },
        { ...entry, type: 'user', isSidechain: true, message: { content: 'Another conversation' } },
      ]),
    );

    await row.click({ button: 'right' });
    await window.getByRole('menuitem', { name: 'Hand off to…' }).click();
    await expect(note).toHaveValue(new RegExp(progress, 'u'));
    const text = await note.inputValue();
    expect(text).toContain(request);
    expect(text).not.toMatch(/Private reasoning|Another conversation/);
    expect(await shim.codexRuns()).toEqual([]);

    const edited = `${text}\n\nUse the project's committed tests as a baseline.`;
    await note.fill(edited);
    await dialog.getByRole('button', { name: 'Start Codex' }).click();
    await expect(dialog).toBeHidden();
    await expect
      .poll(async () => (await shim.codexRuns()).map((args) => args.at(-1)))
      .toEqual([edited]);
    await expect(terminal).toBeFocused();
    const sessions = await listSessions(window);
    expect(
      sessions.map(({ agent, cwd, workspaceId, status }) => [agent, cwd, workspaceId, status.kind]),
    ).toEqual(
      ['claude', 'codex'].map((agent) => [agent, claude.cwd, claude.workspaceId, 'running']),
    );
    expect(sessions[0]?.id).toBe(claude.id);

    const rollout = await glob('sessions/*/*/*/rollout-*.jsonl', { cwd: shim.codexHome }).next();
    if (rollout.done) throw new Error('The Codex stand-in saved no rollout');
    await appendFile(
      join(shim.codexHome, rollout.value),
      jsonl([
        { type: 'event_msg', payload: { type: 'user_message', message: edited } },
        {
          type: 'response_item',
          payload: { type: 'function_call_output', output: 'Raw tool output'.repeat(320_000) },
        },
        {
          type: 'response_item',
          payload: {
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: 'Invalid input tests now pass.' }],
          },
        },
      ]),
    );
    await expect
      .poll(
        async () => (await listSessions(window)).find(({ agent }) => agent === 'codex')?.resumeId,
      )
      .toBeDefined();
    await runFromPalette(window, 'Hand off', /Hand off to/);
    await expect(dialog).toHaveAccessibleName('Hand off from Codex');
    await expect(note).toHaveValue(/Invalid input tests now pass/);
    const reverse = await note.inputValue();
    expect(reverse).toContain(request);
    expect(reverse).toContain('[Some conversation history omitted]');
    expect(reverse).not.toContain('Raw tool output');
    await expect(dialog.getByRole('button', { name: 'Start Claude Code' })).toBeEnabled();
  } finally {
    await launched.close();
  }
});
