import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, test } from '@playwright/test';
import type { TerminalSessionId } from '../src/shared/terminal';
import { createAgentShim } from './agent-shim';
import { quitApp, sameState } from './launch';
import { listSessions, rowOf } from './ui';
import { addProject, choose, createRepo, createWorkspace } from './workspace';

const jsonl = (records: object[]) =>
  records.map((record) => JSON.stringify(record) + '\n').join('');

test('keeps conversations saved before a task changed folders accessible through handoff', async () => {
  const shim = await createAgentShim();
  const repo = await createRepo();
  const config = join(shim.dir, 'claude-config');
  const runs = sameState({ ...shim.env, CLAUDE_CONFIG_DIR: config });
  try {
    const first = await runs.launch();
    const project = await addProject(first, repo.root);
    const task = await createWorkspace(first.window, project, 'Prototype');
    await quitApp(first);

    const original = join(first.userDataDir, 'tasks', task.id);
    await mkdir(original, { recursive: true });
    await writeFile(join(original, 'draft.md'), 'Original draft');
    await writeFile(join(task.path, 'draft.md'), 'Worktree draft');
    const claudeId = randomUUID();
    const codexId = randomUUID();
    const timestamp = new Date().toISOString();
    const claudeDir = join(config, 'projects', original.replace(/[^a-z0-9]/gi, '-'));
    const codexDir = join(shim.codexHome, 'archived_sessions');
    await Promise.all([
      mkdir(claudeDir, { recursive: true }),
      mkdir(codexDir, { recursive: true }),
    ]);
    await writeFile(
      join(claudeDir, `${claudeId}.jsonl`),
      jsonl([
        {
          cwd: original,
          sessionId: claudeId,
          type: 'user',
          message: { content: 'Keep the interface we discussed.' },
        },
      ]),
    );
    await writeFile(
      join(codexDir, `rollout-legacy-${codexId}.jsonl`),
      jsonl([
        {
          type: 'session_meta',
          payload: { id: codexId, cwd: original, timestamp, originator: 'codex-tui' },
        },
        { type: 'event_msg', payload: { type: 'user_message', message: 'Keep my draft context.' } },
      ]),
    );
    const kept = [
      { agent: 'claude', title: 'Saved Claude', cwd: original, resumeId: claudeId },
      {
        agent: 'codex',
        title: 'Saved Codex',
        cwd: task.path,
        resumeFrom: original,
        resumeId: codexId,
      },
      { agent: 'antigravity', title: 'Saved Antigravity', cwd: original },
    ].map((saved, index) => ({
      ...saved,
      id: randomUUID() as TerminalSessionId,
      workspaceId: task.id,
      size: { rows: 24, cols: 80 },
      createdAt: index,
      status: { kind: 'past' },
      programs: [],
    }));

    const db = new DatabaseSync(join(first.userDataDir, 'state.db'));
    try {
      const insert = db.prepare(
        'INSERT INTO kept_sessions (id, workspace_id, info) VALUES (?, ?, ?)',
      );
      for (const session of kept) insert.run(session.id, task.id, JSON.stringify(session));
    } finally {
      db.close();
    }

    const { window: page } = await runs.launch();
    await rowOf(page, task.name).click();
    const [listed] = await page.evaluate(() => window.disnodo.workspaces.list());
    expect(listed).toMatchObject({ id: task.id, projectId: project.id, path: task.path });
    expect(await listSessions(page)).toEqual(kept);
    expect(await readFile(join(original, 'draft.md'), 'utf8')).toBe('Original draft');
    expect(await readFile(join(task.path, 'draft.md'), 'utf8')).toBe('Worktree draft');

    await page.getByRole('button', { name: /^not running Saved Claude/ }).click();
    await expect(page.getByRole('button', { name: 'Reopen Claude Code' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Hand off to…' }).click();
    const claude = page.getByRole('dialog', { name: 'Hand off from Claude Code' });
    await expect(claude.getByRole('textbox', { name: 'Handoff note' })).toHaveValue(
      /Keep the interface/,
    );
    await page.keyboard.press('Escape');
    await expect(claude).toBeHidden();

    await page.getByRole('button', { name: /^not running Saved Codex/ }).click();
    await expect(page.getByRole('button', { name: 'Reopen Codex' })).toHaveCount(0);
    const result = await page.evaluate(
      ([workspaceId, resume]) =>
        window.disnodo.terminal.create({ workspaceId, resume, size: { rows: 24, cols: 80 } }),
      [task.id, kept[1]!.id] as const,
    );
    expect(result).toEqual({ ok: false, error: 'That conversation cannot be reopened.' });
    await page.getByRole('button', { name: 'Hand off to…' }).click();
    const codex = page.getByRole('dialog', { name: 'Hand off from Codex' });
    await expect(codex.getByRole('textbox', { name: 'Handoff note' })).toHaveValue(
      /Keep my draft context/,
    );
    await choose(page, 'Receiving agent', 'Codex');
    await codex.getByRole('button', { name: 'Start Codex' }).click();
    await expect(codex).toBeHidden();
    const sessions = await listSessions(page);
    expect(sessions.slice(0, 3)).toEqual(kept);
    expect(sessions[3]).toMatchObject({
      workspaceId: task.id,
      cwd: task.path,
      agent: 'codex',
      status: { kind: 'running' },
    });
    await expect
      .poll(async () => (await shim.codexRuns())[0]?.at(-1))
      .toContain('Keep my draft context.');
  } finally {
    await runs.dispose();
    await repo.remove();
    await shim.remove();
  }
});
