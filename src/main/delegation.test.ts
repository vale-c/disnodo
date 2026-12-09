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
  /** A run of the app: the host, like the persistent runtime, keeps every session through it. */
  const run = async () => {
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
    return service;
  };
  let service = await run();
  const restart = async () => {
    service.dispose();
    service = await run();
  };
  /** A shell in the caller's workspace, started with its token as the launcher does. */
  const terminal = async () => {
    const id = crypto.randomUUID() as TerminalSessionId;
    const env = service.envFor({ workspaceId: 'caller' as WorkspaceId, sessionId: id }, undefined);
    await host.create({
      id,
      workspaceId: 'caller' as WorkspaceId,
      cwd: dir,
      size,
      command: shell,
      env,
    });
    return { id, token: env[delegationEnv.token]! };
  };
  const token = service.envFor(
    { workspaceId: 'caller' as WorkspaceId, sessionId: 'caller-session' as TerminalSessionId },
    undefined,
  )[delegationEnv.token]!;
  const askAs = (token: string, request: DelegationRequest) =>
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
  const ask = (request: DelegationRequest) => askAs(token, request);
  const show = async (target: string) => {
    const response = await ask({ op: 'show', target, lines: 20 });
    if (!response.ok) throw new Error(response.error);
    return response.value as DelegateStatus;
  };
  return { dir, db, host, ask, askAs, show, terminal, restart };
}

const size = { cols: 80, rows: 24 };

describe('delegation', { timeout: 30_000 }, () => {
  it('keeps a token through a restart only while its terminal runs, and only for its own work', async () => {
    const { db, host, askAs, terminal, restart } = await delegation(fixtureAgent);
    const first = await terminal();
    const second = await terminal();
    expect(await askAs(first.token, { op: 'new', name: 'firsts', task: 't' })).toMatchObject({
      ok: true,
    });
    expect(await askAs(second.token, { op: 'new', name: 'seconds', task: 't' })).toMatchObject({
      ok: true,
    });
    const names = async (token: string) => {
      const listed = await askAs(token, { op: 'list' });
      return listed.ok ? (listed.value as DelegateStatus[]).map(({ name }) => name) : listed.error;
    };
    const refused = /not started by this Disnodo/;

    await restart();
    expect(await names(first.token)).toEqual(['firsts']);
    expect(await names(second.token)).toEqual(['seconds']);
    // A token reaches nothing another terminal delegated, however it names it.
    const across = await askAs(first.token, { op: 'show', target: 'seconds' });
    expect(across.ok ? 'reached' : across.error).toMatch(/No work this terminal delegated/);
    // Only hashes are stored.
    const stored = JSON.stringify(db.prepare('SELECT * FROM delegation_tokens').all());
    expect(stored).not.toContain(first.token);
    expect(stored).not.toContain(second.token);

    // Closing a terminal revokes its token at once, and for good.
    await host.close(second.id);
    expect(await names(second.token)).toMatch(refused);
    // So does its shell ending, which leaves the terminal open.
    host.get(first.id)!.write('exit\n');
    await until(() => host.get(first.id)?.info.status.kind === 'exited', 'the shell to exit');
    expect(await names(first.token)).toMatch(refused);
    await restart();
    expect(await names(first.token)).toMatch(refused);
    expect(await names(second.token)).toMatch(refused);
    expect(db.prepare('SELECT * FROM delegation_tokens').all()).toEqual([]);
  });

  it('forgets at a restart the token of a terminal whose session did not run through it', async () => {
    const { ask, restart } = await delegation(fixtureAgent);
    // The test's own caller has no session in the host: as after a crash without the runtime.
    expect((await ask({ op: 'list' })).ok).toBe(true);
    await restart();
    expect(await ask({ op: 'list' })).toMatchObject({ ok: false });
  });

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
