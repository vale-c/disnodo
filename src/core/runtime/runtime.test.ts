import { randomUUID } from 'node:crypto';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
} from 'node:fs';
import { createConnection, createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TerminalSessionId, TerminalSessionInfo } from '@shared/terminal';
import type { WorkspaceId } from '@shared/workspace';
import { claimEndpoint, preparePrivateDir, probe, readIdentity, runtimePaths } from './endpoint';
import { RuntimeConnection } from './runtime-client';
import { RuntimeServer } from './runtime-server';
import { exists } from '../process/inspect';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function folder(): string {
  const dir = mkdtempSync(join(tmpdir(), 'rt-'));
  cleanups.push(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

async function startRuntime(idleMs = 60_000) {
  const paths = runtimePaths(folder());
  const exited = vi.fn();
  const server = new RuntimeServer({ paths, build: 'test', idleMs, onExit: exited });
  expect(await server.start()).toBe(true);
  cleanups.push(() => server.stop(200));
  return { server, paths, exited };
}

async function connect(socket: string, keep = true) {
  const connection = await RuntimeConnection.connect(socket, keep);
  cleanups.push(() => {
    connection.close();
  });
  return connection;
}

const shell = (script: string) => ({
  file: '/bin/sh',
  args: ['-c', script],
  cwd: homedir(),
  env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin' },
  workspaceId: randomUUID() as WorkspaceId,
});

describe('the runtime connection', () => {
  it('ends every session and service once an app that keeps nothing goes, as when it crashes', async () => {
    const { paths, exited } = await startRuntime();
    const kept = await connect(paths.socket, false);
    kept.send({ op: 'keep', on: true });
    const survivor = await kept.spawner(
      randomUUID() as TerminalSessionId,
      shell('sleep 30'),
      { cols: 80, rows: 24 },
      () => undefined,
    );
    kept.close();
    const survivorPid = (survivor.info.status as { pid: number }).pid;
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(exists(survivorPid)).toBe(true);

    const app = await connect(paths.socket, false);
    const service = await app.startService(randomUUID() as WorkspaceId, {
      command: 'sleep 30',
      cwd: homedir(),
      env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin' },
    });
    app.close();
    await vi.waitFor(() => {
      expect(exited).toHaveBeenCalled();
    });
    expect(exists(survivorPid)).toBe(false);
    expect(exists(-service.group)).toBe(false);
  });

  it('keeps a session running after the app disconnects, and hands it to the next app', async () => {
    const { paths } = await startRuntime();
    const first = await connect(paths.socket);
    const id = randomUUID() as TerminalSessionId;
    const session = await first.spawner(
      id,
      shell('echo started; while :; do sleep 0.05; done'),
      { cols: 80, rows: 24 },
      () => undefined,
    );
    const pid = (session.info.status as { pid: number }).pid;
    first.close();

    const second = await connect(paths.socket);
    expect(second.initialSessions.map((info) => [info.id, info.status])).toEqual([
      [id, { kind: 'running', pid }],
    ]);
    const [adopted] = second.adopt(() => undefined);
    let screen = '';
    adopted!.attach({
      reset: (snapshot) => (screen += snapshot),
      data: (data) => (screen += data),
      exit: () => undefined,
    });
    await vi.waitFor(() => {
      expect(screen).toContain('started');
    });
  });

  it('does not take a stall of the app itself for a runtime that stopped answering', async () => {
    const { paths } = await startRuntime();
    const hidden = `${paths.socket}.real`;
    renameSync(paths.socket, hidden);
    let held: Buffer[] | undefined;
    let toApp: ((chunk: Buffer) => void) | undefined;
    const relay = createServer((app) => {
      const upstream = createConnection(hidden);
      toApp = (chunk) => app.write(chunk);
      upstream.on('data', (chunk) => {
        if (held) held.push(chunk);
        else app.write(chunk);
      });
      app.on('data', (chunk) => upstream.write(chunk));
      app.on('close', () => upstream.destroy());
    });
    await new Promise<void>((resolve) => relay.listen(paths.socket, resolve));
    cleanups.push(() => new Promise((resolve) => relay.close(resolve)));
    const app = await connect(paths.socket);
    const id = randomUUID() as TerminalSessionId;
    await app.spawner(id, shell('sleep 30'), { cols: 80, rows: 24 }, () => undefined);
    held = [];
    const answer = app.call({ op: 'screenText', id, count: 5 }, 300);
    await vi.waitFor(() => {
      expect(held?.length).toBeGreaterThan(0);
    });
    // The answer arrives, then the app's event loop stalls past the deadline before reading it.
    await new Promise<void>((resolve) => {
      setTimeout(() => {
        setImmediate(() => {
          for (const chunk of held ?? []) toApp?.(chunk);
          held = undefined;
          const until = Date.now() + 500;
          while (Date.now() < until) {
            // Busy.
          }
          resolve();
        });
      }, 150);
    });
    await expect(answer).resolves.toBeTypeOf('string');
    expect(app.lost).toBe(false);
  });

  it('takes a runtime that stops answering for lost, rather than waiting on it forever', async () => {
    const { paths } = await startRuntime();
    const hidden = `${paths.socket}.real`;
    renameSync(paths.socket, hidden);
    let frozen = false;
    const relay = createServer((app) => {
      const upstream = createConnection(hidden);
      upstream.on('data', (chunk) => {
        if (!frozen) app.write(chunk);
      });
      app.on('data', (chunk) => {
        if (!frozen) upstream.write(chunk);
      });
      app.on('close', () => upstream.destroy());
    });
    await new Promise<void>((resolve) => relay.listen(paths.socket, resolve));
    cleanups.push(() => new Promise((resolve) => relay.close(resolve)));
    const app = await connect(paths.socket);
    const session = await app.spawner(
      randomUUID() as TerminalSessionId,
      shell('sleep 30'),
      { cols: 80, rows: 24 },
      () => undefined,
    );
    frozen = true;
    await expect(session.foregroundJob()).rejects.toThrow('stopped answering');
    expect(app.lost).toBe(true);
    expect(session.info.status.kind).toBe('exited');
    await session.end(100);
  }, 15_000);

  it('gives control to the newest app and cuts the previous one off', async () => {
    const { paths } = await startRuntime();
    const first = await connect(paths.socket);
    const lost = vi.fn();
    first.onLost(lost);
    await connect(paths.socket);
    await vi.waitFor(() => {
      expect(lost).toHaveBeenCalled();
    });
    await expect(first.call({ op: 'shutdown' })).rejects.toThrow();
  });

  it('shows a session as ended when the runtime dies, instead of dropping it', async () => {
    const { server, paths } = await startRuntime();
    const connection = await connect(paths.socket);
    const changes = vi.fn();
    const session = await connection.spawner(
      randomUUID() as TerminalSessionId,
      shell('sleep 30'),
      { cols: 80, rows: 24 },
      changes,
    );
    await server.stop(200);
    await vi.waitFor(() => {
      expect(session.info.status).toMatchObject({ kind: 'exited' });
    });
    await expect(session.ended).resolves.toBeUndefined();
  });

  it('exits once it has no sessions and no app, and removes its socket and identity', async () => {
    const { paths, exited } = await startRuntime(100);
    const connection = await connect(paths.socket);
    expect(readIdentity(paths.identity)?.pid).toBe(process.pid);
    connection.close();
    await vi.waitFor(() => {
      expect(exited).toHaveBeenCalled();
    });
    expect(await probe(paths.socket)).toBe('dead');
    expect(readIdentity(paths.identity)).toBeUndefined();
  });

  it('stops every session when asked to stop everything', async () => {
    const { paths, exited } = await startRuntime();
    const connection = await connect(paths.socket);
    const infos: TerminalSessionInfo[] = [];
    for (let i = 0; i < 3; i++) {
      const session = await connection.spawner(
        randomUUID() as TerminalSessionId,
        shell('sleep 30'),
        { cols: 80, rows: 24 },
        () => undefined,
      );
      infos.push(session.info);
    }
    await connection.shutdown();
    expect(exited).toHaveBeenCalled();
    for (const info of infos) {
      const pid = (info.status as { pid: number }).pid;
      expect(() => process.kill(pid, 0)).toThrow();
    }
  });
});

describe('services the runtime runs', () => {
  const service = (command: string) => ({
    command,
    cwd: homedir(),
    env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin' },
  });
  const groupAlive = (group: number) => {
    try {
      process.kill(-group, 0);
      return true;
    } catch {
      return false;
    }
  };

  it('keep running without an app, and the next app gets their output, their exit and their stop', async () => {
    const { paths } = await startRuntime();
    const first = await connect(paths.socket);
    const workspaceId = randomUUID() as WorkspaceId;
    const started = await first.startService(
      workspaceId,
      service('echo serving; sleep 30 & sleep 30'),
    );
    cleanups.push(() => {
      if (groupAlive(started.group)) process.kill(-started.group, 'SIGKILL');
    });
    await vi.waitFor(() => {
      expect(started.output).toContain('serving');
    });
    first.close();

    const second = await connect(paths.socket);
    const [adopted] = second.adoptServices();
    expect(adopted?.workspaceId).toBe(workspaceId);
    expect(adopted?.service.group).toBe(started.group);
    expect(adopted?.service.output).toContain('serving');
    expect(adopted?.service.exit).toBeUndefined();
    expect(second.adoptServices()).toEqual([]);
    expect(second.held).toBe(1);

    await adopted!.service.stop({ graceMs: 1_000 });
    expect(groupAlive(started.group)).toBe(false);
    await expect(adopted!.service.exited).resolves.toMatchObject({ code: null });
    expect(second.held).toBe(0);
  });

  it('keep how a service ended while no app was there, past the idle wait, until an app takes it in', async () => {
    const { paths, exited } = await startRuntime(100);
    const first = await connect(paths.socket);
    const started = await first.startService(
      randomUUID() as WorkspaceId,
      service('sleep 0.3; echo bye; exit 3'),
    );
    first.close();
    expect(started.exit).toBeUndefined();
    await new Promise((resolve) => setTimeout(resolve, 800));
    expect(exited).not.toHaveBeenCalled();
    const second = await connect(paths.socket);
    const [adopted] = second.adoptServices();
    expect(adopted?.service.output).toContain('bye');
    await expect(adopted!.service.exited).resolves.toEqual({ code: 3, signal: null });
    await adopted!.service.stop();
    second.close();
    await vi.waitFor(() => {
      expect(exited).toHaveBeenCalled();
    });
  });

  it('hand the next app what a service writes and how it ends before the app takes it in', async () => {
    const { paths } = await startRuntime();
    const first = await connect(paths.socket);
    await first.startService(
      randomUUID() as WorkspaceId,
      service('echo early; sleep 0.4; echo late; exit 4'),
    );
    first.close();
    const second = await connect(paths.socket);
    await new Promise((resolve) => setTimeout(resolve, 900));
    const [adopted] = second.adoptServices();
    expect(adopted?.service.output).toContain('late');
    await expect(adopted!.service.exited).resolves.toEqual({ code: 4, signal: null });
  });

  it(
    'are never reported stopped by an app that can no longer reach the runtime',
    { timeout: 20_000 },
    async () => {
      const { paths } = await startRuntime();
      const first = await connect(paths.socket);
      const started = await first.startService(randomUUID() as WorkspaceId, service('sleep 30'));
      const second = await connect(paths.socket);
      await vi.waitFor(() => {
        expect(first.lost).toBe(true);
      });
      await expect(started.stop()).rejects.toThrow(/cannot be reached/);
      expect(groupAlive(started.group)).toBe(true);
      const [adopted] = second.adoptServices();
      await adopted!.service.stop({ graceMs: 500 });
      expect(groupAlive(started.group)).toBe(false);
    },
  );

  it('lose no message that arrives in the same chunk as the handshake', async () => {
    const dir = folder();
    const socket = join(dir, 'split.sock');
    const id = randomUUID();
    const info = { id, workspaceId: randomUUID(), group: 999_999, output: '', exit: null };
    const ready = JSON.stringify({
      t: 'ready',
      runtime: { pid: 1, protocol: 2, build: 'test', startedAt: 0 },
      sessions: [],
      services: [info],
    });
    const output = JSON.stringify({ t: 'serviceOutput', id, text: 'split line' });
    const server = createServer((connection) => {
      connection.once('data', () => {
        connection.write(`${ready}\n${output.slice(0, 10)}`);
        setTimeout(() => connection.write(`${output.slice(10)}\n`), 50);
      });
      connection.on('data', () => undefined);
      connection.on('error', () => undefined);
    });
    await new Promise<void>((resolve) => server.listen(socket, resolve));
    cleanups.push(() => new Promise((resolve) => server.close(resolve)));
    const connection = await connect(socket);
    const [adopted] = connection.adoptServices();
    await vi.waitFor(() => {
      expect(adopted?.service.output).toBe('split line');
    });
    expect(connection.lost).toBe(false);
  });

  it('keep an idle runtime alive while they run', async () => {
    const { paths, exited } = await startRuntime(100);
    const connection = await connect(paths.socket);
    await connection.startService(randomUUID() as WorkspaceId, service('sleep 30'));
    connection.close();
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(exited).not.toHaveBeenCalled();
  });

  it('end with everything else when the app stops it all', async () => {
    const { paths, exited } = await startRuntime();
    const connection = await connect(paths.socket);
    const started = await connection.startService(
      randomUUID() as WorkspaceId,
      service('trap "" TERM; echo ready; sleep 30 & sleep 30'),
    );
    await vi.waitFor(() => {
      expect(started.output).toContain('ready');
    });
    await connection.shutdown();
    expect(exited).toHaveBeenCalled();
    expect(groupAlive(started.group)).toBe(false);
  });
});

describe('the runtime socket', () => {
  it('is not taken from a runtime that answers', async () => {
    const { paths } = await startRuntime();
    const second = new RuntimeServer({ paths, build: 'test' });
    expect(await second.start()).toBe(false);
    await expect(connect(paths.socket)).resolves.toBeInstanceOf(RuntimeConnection);
  });

  it('replaces a socket nobody answers on, and is private to the user', async () => {
    const dir = folder();
    const { socket } = runtimePaths(dir);
    const stale = await claimEndpoint(socket, () => undefined);
    if (stale === 'taken') throw new Error('expected a free socket');
    await new Promise<void>((resolve) =>
      stale.server.close(() => {
        resolve();
      }),
    );
    expect(await probe(socket)).toBe('dead');
    const fresh = await claimEndpoint(socket, () => undefined);
    if (fresh === 'taken') throw new Error('a dead socket was not replaced');
    cleanups.push(() => fresh.server.close());
    expect(await probe(socket)).toBe('live');
    expect(statSync(socket).mode & 0o777).toBe(0o600);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    stale.release();
    expect(await probe(socket)).toBe('live');
  });

  it('makes a shared folder private again', async () => {
    const dir = join(folder(), 'runtime');
    mkdirSync(dir, { mode: 0o755 });
    chmodSync(dir, 0o755);
    const claimed = await claimEndpoint(runtimePaths(dir).socket, () => undefined);
    if (claimed === 'taken') throw new Error('expected a free socket');
    cleanups.push(() => claimed.server.close());
    expect(statSync(dir).mode & 0o777).toBe(0o700);
  });

  it('refuses a folder that is a symlink or belongs to another user', () => {
    const target = folder();
    const link = join(folder(), 'runtime');
    symlinkSync(target, link);
    expect(() => {
      preparePrivateDir(link);
    }).toThrow(/is not a folder/);
    if (process.getuid?.() !== 0) {
      expect(() => {
        preparePrivateDir('/');
      }).toThrow(/belongs to another user/);
    }
  });

  it('is not connected to when its folder is open to other users, even if something answers', async () => {
    const dir = join(folder(), 'shared');
    mkdirSync(dir);
    chmodSync(dir, 0o777);
    const socket = join(dir, 'runtime.sock');
    const received: string[] = [];
    const impostor = createServer((connection) => {
      connection.on('data', (chunk) => received.push(chunk.toString()));
      connection.write(
        `${JSON.stringify({ t: 'ready', runtime: { pid: 1, protocol: 2, build: 'test', startedAt: 0 }, sessions: [], services: [] })}\n`,
      );
    });
    await new Promise<void>((resolve) => impostor.listen(socket, resolve));
    cleanups.push(() => new Promise((resolve) => impostor.close(resolve)));
    await expect(RuntimeConnection.connect(socket, true)).rejects.toThrow(/only this user/);
    expect(received).toEqual([]);
  });

  it('gives control only to an app that says hello, not to a probe', async () => {
    const { paths } = await startRuntime();
    const app = await connect(paths.socket);
    expect(await probe(paths.socket)).toBe('live');
    await expect(
      app.call({ op: 'agentRunning', id: randomUUID() as TerminalSessionId }),
    ).rejects.toThrow(/Unknown session/);
    expect(app.lost).toBe(false);
  });
});
