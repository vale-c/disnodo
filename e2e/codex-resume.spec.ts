import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { createAgentShim } from './agent-shim';
import { quitApp, sameState } from './launch';
import { listSessions, openTerminal, rowOf, typeInTerminal, waitForTerminal } from './ui';
import { addProject, createRepo, createWorkspace } from './workspace';

test('a Codex session reopens in place by the id Codex gave it, not the folder’s latest', async () => {
  const shim = await createAgentShim();
  const repo = await createRepo();
  const runs = sameState(shim.env);
  try {
    const first = await runs.launch();
    const project = await addProject(first, repo.root);
    await createWorkspace(first.window, project, 'Codex work');
    await rowOf(first.window, 'Codex work').click();
    await openTerminal(first.window, 'Codex');
    await waitForTerminal(first.window, /status protocol supported/);
    await typeInTerminal(first.window, 'state=working');

    const id = await readFile(shim.codexIdFile, 'utf8');
    const session = async () => (await listSessions(first.window)).find((s) => s.agent === 'codex');
    await expect.poll(async () => (await session())?.resumeId).toBe(id);

    // Codex started by hand here later is the folder's latest session.
    const { cwd, id: sessionId } = (await session())!;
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
    await expect(second.window.getByText('was mid-turn when Disnodo ended')).toBeVisible();
    await second.window.getByRole('button', { name: 'Reopen Codex' }).click();
    await waitForTerminal(second.window, /status protocol supported/);

    const bypass = '--dangerously-bypass-approvals-and-sandbox';
    expect(await shim.codexRuns()).toEqual([
      ['--no-daemon', bypass],
      ['--no-daemon', 'resume', id, bypass],
    ]);
    const resumed = (await listSessions(second.window)).filter((s) => s.agent === 'codex');
    expect(resumed.map((s) => [s.id, s.status.kind, s.resumeId])).toEqual([
      [sessionId, 'running', id],
    ]);
  } finally {
    await runs.dispose();
    await shim.remove();
    await repo.remove();
  }
});
