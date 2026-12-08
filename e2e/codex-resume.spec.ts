import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { createAgentShim } from './agent-shim';
import { launchApp, type LaunchedApp } from './launch';
import { quitApp } from './quit-helpers';
import { listSessions, rowOf } from './sidebar-helpers';
import { killSessions, typeInTerminal, waitForTerminal } from './terminal-helpers';
import { addProject, createRepo, createWorkspace, openTerminal } from './workspace';

const runs = async (log: string): Promise<string[][]> =>
  (await readFile(log, 'utf8').catch(() => ''))
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as string[]);

test('a Codex session resumes by the id Codex gave it, not the folder’s latest', async () => {
  const shim = await createAgentShim();
  const repo = await createRepo();
  const scratch = await mkdtemp(join(tmpdir(), 'disnodo-codex-'));
  const log = join(scratch, 'args.jsonl');
  const env = { ...shim.env, CODEX_HOME: join(scratch, 'codex-home'), CODEX_ARGS_LOG: log };
  const launched: LaunchedApp[] = [];
  try {
    const first = await launchApp(env, { keepUserData: true });
    launched.push(first);
    const project = await addProject(first, repo.root);
    await createWorkspace(first.window, project, 'Codex work');
    await rowOf(first.window, 'Codex work').click();
    await openTerminal(first.window, 'Codex');
    await waitForTerminal(first.window, /status protocol supported/);
    await typeInTerminal(first.window, 'state=working');

    const id = await readFile(`${log}.id`, 'utf8');
    const session = async () => (await listSessions(first.window)).find((s) => s.agent === 'codex');
    await expect.poll(async () => (await session())?.resumeId).toBe(id);

    // Codex started by hand in the same folder afterwards is the folder's latest session, and
    // must not take this one's place.
    const { cwd } = (await session())!;
    const now = new Date();
    const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) =>
      String(n).padStart(2, '0'),
    );
    const other = '01a25667-3286-7060-8940-67fe1fe9ad9a';
    const meta = { id: other, cwd, timestamp: now.toISOString(), originator: 'codex-tui' };
    await writeFile(
      join(scratch, 'codex-home', 'sessions', ...day, `rollout-later-${other}.jsonl`),
      `${JSON.stringify({ type: 'session_meta', payload: meta })}\n`,
    );

    await quitApp(first);
    const second = await launchApp(env, { userDataDir: first.userDataDir, keepUserData: true });
    launched.push(second);
    await rowOf(second.window, 'Codex work').click();
    await second.window.getByRole('button', { name: 'Resume Codex' }).click();
    await waitForTerminal(second.window, /status protocol supported/);

    // Full access is the default, so both launches carry Codex's bypass flag.
    const bypass = '--dangerously-bypass-approvals-and-sandbox';
    expect(await runs(log)).toEqual([[bypass], ['resume', id, bypass]]);
    const resumed = (await listSessions(second.window)).filter((s) => s.agent === 'codex');
    expect(resumed.map((s) => [s.status.kind, s.resumeId])).toEqual([['running', id]]);
  } finally {
    for (const run of launched) {
      await killSessions(run.window).catch(() => undefined);
      await run.close().catch(() => undefined);
    }
    if (launched[0]) await rm(launched[0].userDataDir, { recursive: true, force: true });
    await rm(scratch, { recursive: true, force: true });
    await shim.remove();
    await repo.remove();
  }
});
