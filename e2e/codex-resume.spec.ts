import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { createAgentShim } from './agent-shim';
import { answerConfirmations, askedConfirmations, quitApp, sameState } from './launch';
import { listSessions, openTerminal, rowOf, tree, typeInTerminal, waitForTerminal } from './ui';
import { addProject, createRepo, createWorkspace } from './workspace';

test('a Codex session reopens in place by the id Codex gave it, not the folder’s latest, after a quit or an archive', async () => {
  const shim = await createAgentShim();
  const repo = await createRepo();
  const runs = sameState(shim.env);
  try {
    const first = await runs.launch();
    const project = await addProject(first, repo.root);
    const task = await createWorkspace(first.window, project, 'Codex work');
    await rowOf(first.window, 'Codex work').click();
    await openTerminal(first.window, 'Codex');
    await waitForTerminal(first.window, /status protocol supported/);
    await typeInTerminal(first.window, 'state=working');

    const id = await readFile(shim.codexIdFile, 'utf8');
    const session = async () => (await listSessions(first.window)).find((s) => s.agent === 'codex');
    await expect.poll(async () => (await session())?.resumeId).toBe(id);

    // Codex started by hand here later is the folder's latest session.
    const { cwd, id: sessionId } = (await session())!;
    expect(cwd).toBe(task.path);
    const now = new Date();
    const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) =>
      String(n).padStart(2, '0'),
    );
    const other = '01a25667-3286-7060-8940-67fe1fe9ad9a';
    const meta = { id: other, cwd, timestamp: now.toISOString(), originator: 'codex-tui' };
    await writeFile(
      join(shim.codexHome, 'sessions', ...day, `rollout-later-${other}.jsonl`),
      `${JSON.stringify({ type: 'session_meta', payload: meta })}\n`,
    );

    await quitApp(first);
    const second = await runs.launch();
    await rowOf(second.window, 'Codex work').click();
    // It was mid-turn when Disnodo quit, and says so.
    await expect(second.window.getByText('was mid-turn when Disnodo ended it')).toBeVisible();
    await second.window.getByRole('button', { name: 'Reopen Codex' }).click();
    await waitForTerminal(second.window, /status protocol supported/);

    const bypass = '--dangerously-bypass-approvals-and-sandbox';
    expect(await shim.codexRuns()).toEqual([
      ['--no-daemon', bypass],
      ['--no-daemon', 'resume', id, bypass],
    ]);
    const resumed = (await listSessions(second.window)).filter((s) => s.agent === 'codex');
    expect(resumed.map((s) => [s.id, s.status.kind, s.resumeId, s.cwd])).toEqual([
      [sessionId, 'running', id, task.path],
    ]);

    // Archive ends it and keeps the conversation; once restored, it reopens in place again.
    const archive = tree(second.window).getByRole('button', {
      name: 'Archive Codex work',
      exact: true,
    });
    await answerConfirmations(second.app, 1);
    await archive.click();
    await expect
      .poll(() => askedConfirmations(second.app))
      .toEqual(['Archive Codex work with Codex running?']);
    expect((await listSessions(second.window))[0]?.status.kind).toBe('running');

    await answerConfirmations(second.app, 0);
    await archive.click();
    await expect
      .poll(async () => (await listSessions(second.window)).map((s) => [s.id, s.status.kind]))
      .toEqual([[sessionId, 'past']]);
    await second.window.getByRole('status').getByRole('button', { name: 'Restore task' }).click();
    await second.window.getByRole('button', { name: 'Reopen Codex' }).click();
    await waitForTerminal(second.window, /status protocol supported/);
    expect((await shim.codexRuns()).at(-1)).toEqual(['--no-daemon', 'resume', id, bypass]);
    expect((await listSessions(second.window)).map((s) => [s.id, s.status.kind, s.cwd])).toEqual([
      [sessionId, 'running', task.path],
    ]);
    const [restored] = await second.window.evaluate(() => window.disnodo.workspaces.list());
    expect(restored).toMatchObject({ id: task.id, path: task.path, projectId: project.id });
  } finally {
    await runs.dispose();
    await shim.remove();
    await repo.remove();
  }
});
