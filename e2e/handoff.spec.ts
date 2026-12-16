import { randomUUID } from 'node:crypto';
import { appendFile, glob, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { listSessions, rowOf, runFromPalette, waitForTerminal } from './ui';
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
    // Until the dialog takes focus, Escape goes to the terminal.
    await expect(dialog.getByRole('combobox')).toBeFocused();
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

test('a Grok Build handoff reads the selected worktree conversation after a rewind', async () => {
  const home = test.info().outputPath('home');
  const config = test.info().outputPath('grok-config');
  await mkdir(home, { recursive: true });
  const launched = await launchWorkspace(
    { HOME: home, GROK_HOME: config },
    {
      session: false,
      agents: {
        commands: {
          grok: 'if [ "$1" = --version ]; then echo 1.0.106; else echo Grok ready; exec cat; fi',
        },
      },
    },
  );
  try {
    const { window } = launched;
    await runFromPalette(window, 'Start Grok Build', /Start Grok Build/);
    await waitForTerminal(window, /Grok ready/);
    const [grok] = await listSessions(window);
    if (!grok?.resumeId) throw new Error('The Grok Build session has no id');
    const { cwd, resumeId: id } = grok;
    const update = (event: object, sessionId = id, method = 'session/update') => ({
      method,
      params: { sessionId, update: event },
    });
    const chunk = (sessionUpdate: string, text: string, _meta?: object) => ({
      sessionUpdate,
      content: { type: 'text', text },
      _meta,
    });
    const wrongId = randomUUID();
    const save = async (
      group: string,
      summary: { id: string; cwd: string },
      records: object[],
      folderId = summary.id,
    ) => {
      const dir = join(config, 'sessions', group, folderId);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'summary.json'), JSON.stringify({ info: summary }));
      await writeFile(join(dir, 'updates.jsonl'), jsonl(records));
    };
    const unrelated = chunk('user_message_chunk', 'An unrelated conversation');
    await save('other-worktree', { id, cwd: `${cwd}-other` }, [update(unrelated)]);
    await save('mismatched-summary', { id: wrongId, cwd }, [update(unrelated)], id);

    const dialog = window.getByRole('dialog', { name: 'Hand off from Grok Build' });
    await runFromPalette(window, 'Hand off', /Hand off to/);
    await expect(dialog.getByRole('alert')).toHaveText(
      'No saved messages were found for this conversation.',
    );
    await expect(dialog.getByRole('combobox')).toBeFocused();
    await window.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    await save('worktree-0123456789abcdef', { id, cwd }, [
      update(chunk('user_message_chunk', 'Add a ', { promptIndex: 0 })),
      update(chunk('user_message_chunk', 'TOML parser.', { promptIndex: 0 })).params,
      update(chunk('agent_message_chunk', 'The parser is implemented.')),
      update(chunk('user_message_chunk', 'Discarded objective', { promptIndex: 1 })),
      update(chunk('agent_message_chunk', 'Discarded reply')),
      update(
        { sessionUpdate: 'rewind_marker', target_prompt_index: 1 },
        id,
        '_x.ai/session/update',
      ),
      update(chunk('user_message_chunk', 'Add checks for invalid TOML input.', { promptIndex: 1 })),
      update(chunk('user_message_chunk', 'Keep the public API stable.', { promptIndex: 2 })),
      update(chunk('agent_message_chunk', 'The parser ')),
      update(chunk('agent_thought_chunk', 'Private reasoning')),
      update(chunk('agent_message_chunk', 'handles invalid input.')),
      update({ sessionUpdate: 'turn_completed' }, id, '_x.ai/session/update'),
      update(chunk('agent_message_chunk', 'One test remains.')),
      update({
        sessionUpdate: 'user_message_chunk',
        _meta: { interjection: true },
        content: {
          type: 'text',
          text: 'Private model frame',
          _meta: { displayText: 'Keep the error message concise.' },
        },
      }),
      update(chunk('user_message_chunk', 'Hidden follow-up', { hideFromScrollback: true })),
      update(chunk('user_message_chunk', 'Hidden host turn', { hostTurn: true })),
      update(chunk('tool_call_update', 'Private tool output')),
      update(unrelated, wrongId),
    ]);

    await runFromPalette(window, 'Hand off', /Hand off to/);
    const note = dialog.getByRole('textbox', { name: 'Handoff note' });
    await expect(note).toHaveValue(/The parser handles invalid input/);
    const text = await note.inputValue();
    expect(text).toContain(
      'Developer:\nAdd a TOML parser.\n\nAssistant:\nThe parser is implemented.',
    );
    expect(text).toContain('Developer:\nKeep the error message concise.');
    expect(text).toContain(
      'Developer:\nAdd checks for invalid TOML input.\n\nDeveloper:\nKeep the public API stable.\n\n' +
        'Assistant:\nThe parser handles invalid input.\n\nAssistant:\nOne test remains.',
    );
    expect(text).not.toMatch(/Discarded|Private|Hidden|unrelated/);
    await dialog.getByRole('button', { name: 'Start Claude Code' }).click();
    await expect(dialog).toBeHidden();
    const sessions = await listSessions(window);
    expect(sessions.map(({ agent, cwd, workspaceId }) => [agent, cwd, workspaceId])).toEqual(
      ['grok', 'claude'].map((agent) => [agent, cwd, grok.workspaceId]),
    );
  } finally {
    await launched.close();
  }
});
