import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { DelegateStatus, DelegationRequest, DelegationResponse } from '@shared/delegation';
import { delegationEnv } from '@shared/delegation';
import type { TerminalSessionId } from '@shared/terminal';
import type { ProjectId, WorkspaceId, WorkspaceInfo } from '@shared/workspace';
import { agentLaunch } from '../core/agents/agents';
import { openDatabase } from '../core/storage/database';
import { TerminalHost } from '../core/terminal/terminal-host';
import type { WorkspaceManager } from '../core/workspace/manager';
import { Delegation } from './delegation';
import { KeptDelegations } from './delegation-store';

const fixtureAgent = `${process.execPath} ${join(process.cwd(), 'e2e/fixtures/status-agent.mjs')}`;
const cleanups: (() => Promise<unknown>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function until(check: () => boolean | Promise<boolean>, what = 'condition'): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** Delegation over its real socket and terminals, with workspaces that are plain folders. */
async function delegation(command: string) {
  const dir = await mkdtemp(join(tmpdir(), 'disnodo-delegation-'));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  const host = new TerminalHost({ baseEnv: { ...process.env, PS1: '$ ' }, platform: 'linux' });
  cleanups.push(() => host.shutdown({ graceMs: 200 }));
  const db = openDatabase(':memory:');
  cleanups.push(() => {
    db.close();
    return Promise.resolve();
  });
  db.prepare("INSERT INTO projects (id, root, name, created_at) VALUES ('project', ?, 'p', 0)").run(
    dir,
  );
  const workspace = (name: string): WorkspaceInfo => {
    db.prepare(
      `INSERT INTO workspaces (id, project_id, name, branch, path, base_commit, created_at)
       VALUES (?, 'project', ?, ?, ?, 'x', 0)`,
    ).run(name, name, name, join(dir, name));
    return {
      id: name as WorkspaceId,
      projectId: 'project' as ProjectId,
      name,
      branch: name,
      path: dir,
      archived: false,
    } as unknown as WorkspaceInfo;
  };
  const workspaces = [workspace('caller')];
  const manager = {
    workspaces: () => Promise.resolve(workspaces),
    createWorkspace: (_project: ProjectId, name: string) => {
      workspaces.push(workspace(name));
      return Promise.resolve(workspaces.at(-1));
    },
    changeSummary: () => Promise.resolve(null),
  } as unknown as WorkspaceManager;
  const shell = { file: '/bin/sh', args: [] };
  const service = new Delegation({
    dir,
    cliPath: join(dir, 'cli.js'),
    host,
    manager,
    store: new KeptDelegations(db),
    defaultAgent: () => 'claude',
    launch: (request) =>
      Promise.resolve({
        workspaceId: request.workspaceId,
        cwd: dir,
        size: request.size,
        ...agentLaunch(request.agent!, shell, { command, prompt: request.prompt }),
        ...(request.agent !== undefined && { agent: request.agent }),
      }),
  });
  await service.start();
  cleanups.push(() => {
    service.dispose();
    return Promise.resolve();
  });
  const token = service.envFor(
    { workspaceId: 'caller' as WorkspaceId, sessionId: 'caller-session' as TerminalSessionId },
    undefined,
  )[delegationEnv.token]!;
  const ask = (request: DelegationRequest) =>
    new Promise<DelegationResponse>((resolve, reject) => {
      const socket = connect(service.socketPath);
      let answer = '';
      socket.setEncoding('utf8');
      socket.on('connect', () => {
        socket.write(`${JSON.stringify({ token, request })}\n`);
      });
      socket.on('data', (chunk: string) => {
        answer += chunk;
      });
      socket.on('end', () => {
        resolve(JSON.parse(answer) as DelegationResponse);
      });
      socket.on('error', reject);
    });
  const show = async (target: string) => {
    const response = await ask({ op: 'show', target, lines: 20 });
    if (!response.ok) throw new Error(response.error);
    return response.value as DelegateStatus;
  };
  return { dir, ask, show };
}

describe('delegation', { timeout: 30_000 }, () => {
  it('sends nothing once the delegated agent has exited and its terminal is a shell', async () => {
    const { dir, ask, show } = await delegation('true');
    await ask({ op: 'new', name: 'quick', task: 'finish at once' });
    await until(async () => (await show('quick')).screen?.includes('$') ?? false, 'the shell');
    const sent = await ask({ op: 'send', target: 'quick', text: 'touch sent-to-the-shell' });
    expect(sent.ok).toBe(false);
    expect(sent.ok ? '' : sent.error).toMatch(/agent has ended/);
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    expect(existsSync(join(dir, 'sent-to-the-shell'))).toBe(false);
    expect((await show('quick')).state).toBe('ended');
  });

  it('is finished only when the agent reports the end of a turn it was given', async () => {
    const { ask, show } = await delegation(fixtureAgent);
    await ask({ op: 'new', name: 'turns', task: 'the task' });
    await until(async () => (await show('turns')).screen?.includes('status protocol') ?? false);
    // Started, but has said nothing yet: not finished, however long that takes.
    expect(await show('turns')).toMatchObject({ state: 'idle', finished: false, reports: true });

    await ask({ op: 'send', target: 'turns', text: 'state=working' });
    await until(async () => (await show('turns')).state === 'working', 'working');
    expect((await show('turns')).finished).toBe(false);
    await ask({ op: 'send', target: 'turns', text: 'state=done' });
    await until(async () => (await show('turns')).finished, 'the end of the turn');
    expect((await show('turns')).state).toBe('ready');

    // A new instruction: the earlier turn's result no longer answers it.
    await ask({ op: 'send', target: 'turns', text: 'after 1500 state=done:id=second' });
    expect(await show('turns')).toMatchObject({ state: 'ready', finished: false });
    await until(async () => (await show('turns')).finished, 'the second turn');

    // A question for the developer is theirs to answer: the delegating agent cannot.
    await ask({ op: 'send', target: 'turns', text: 'ask permission may I push?' });
    await until(async () => (await show('turns')).state === 'waiting', 'the question');
    const answer = await ask({ op: 'send', target: 'turns', text: 'y' });
    expect(answer.ok ? '' : answer.error).toMatch(
      /waits on the developer \(approve: may I push\?\)/,
    );
    expect((await show('turns')).state).toBe('waiting');
  });
});
