import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, renameSync, rmSync, statSync } from 'node:fs';
import { createConnection, createServer, type Server } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TerminalSessionId, TerminalSessionInfo } from '@shared/terminal';
import type { WorkspaceId } from '@shared/workspace';
import { claimEndpoint, probe, readIdentity, runtimePaths } from './endpoint';
import { RuntimeAuthError, RuntimeConnection } from './runtime-client';
import { keyId, tlsOptions } from './protocol';
import { RuntimeServer } from './runtime-server';
import { createServer as createTlsServer } from 'node:tls';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function folder(): string {
  // Short, under the home folder rather than a tmpfs, like a real user data folder.
  const dir = mkdtempSync(join(tmpdir(), 'rt-'));
  cleanups.push(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

async function startRuntime(key = randomBytes(32), dir = folder(), idleMs = 60_000) {
  const paths = runtimePaths(dir);
  const exited = vi.fn();
  const server = new RuntimeServer({ paths, key, build: 'test', idleMs, onExit: exited });
  expect(await server.start()).toBe(true);
  cleanups.push(() => server.stop(200));
  return { server, paths, key, exited };
}

/** The key store an app keeps: here, a variable. */
function keyring(key: Buffer) {
  const store = { key, stored: [] as Buffer[] };
  return {
    store,
    storeKey: (next: Buffer) => {
      store.key = next;
      store.stored.push(next);
      return Promise.resolve();
    },
  };
}

async function connect(socket: string, key: Buffer, storeKey = (_: Buffer) => Promise.resolve()) {
  const connection = await RuntimeConnection.connect({ socket, key, storeKey });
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
  it('keeps a session running after the app disconnects, and hands it to the next app', async () => {
    const { paths, key } = await startRuntime();
    const ring = keyring(key);
    const first = await connect(paths.socket, ring.store.key, ring.storeKey);
    const id = randomUUID() as TerminalSessionId;
    const session = await first.spawner(
      id,
      shell('echo started; while :; do sleep 0.05; done'),
      { cols: 80, rows: 24 },
      () => undefined,
    );
    const pid = (session.info.status as { pid: number }).pid;
    first.close();

    const second = await connect(paths.socket, ring.store.key, ring.storeKey);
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

  it('refuses an app that does not hold the key, and tells it so', async () => {
    const { paths } = await startRuntime();
    await expect(connect(paths.socket, randomBytes(32))).rejects.toBeInstanceOf(RuntimeAuthError);
  });

  it('refuses to talk to an impostor in the runtime’s place, and reveals nothing to it', async () => {
    const dir = folder();
    const socket = join(dir, 'impostor.sock');
    const key = randomBytes(32);
    const received: Buffer[] = [];
    const impostor: Server = createServer((connection) => {
      connection.on('data', (chunk) => {
        received.push(chunk);
        connection.write('{"t":"ready"}\n');
      });
    });
    await new Promise<void>((resolve) => impostor.listen(socket, resolve));
    cleanups.push(() => new Promise((resolve) => impostor.close(resolve)));
    await expect(connect(socket, key)).rejects.toBeInstanceOf(RuntimeAuthError);
    const seen = Buffer.concat(received);
    expect(seen.includes(key)).toBe(false);
    expect(seen.includes(key.toString('hex'))).toBe(false);
  });

  it('shows a process relaying between app and runtime neither the next key nor any output', async () => {
    const { paths, key } = await startRuntime();
    // Same user, no key: moves the socket aside, listens in its place and passes bytes through.
    const hidden = `${paths.socket}.hidden`;
    renameSync(paths.socket, hidden);
    const seen: Buffer[] = [];
    const relay = createServer((app) => {
      const upstream = createConnection(hidden);
      upstream.on('data', (chunk) => {
        seen.push(chunk);
        app.write(chunk);
      });
      app.on('data', (chunk) => {
        seen.push(chunk);
        upstream.write(chunk);
      });
      app.on('close', () => upstream.destroy());
      upstream.on('close', () => app.destroy());
    });
    await new Promise<void>((resolve) => relay.listen(paths.socket, resolve));
    cleanups.push(() => new Promise((resolve) => relay.close(resolve)));
    const ring = keyring(key);
    const app = await connect(paths.socket, key, ring.storeKey);
    const session = await app.spawner(
      randomUUID() as TerminalSessionId,
      shell('echo SECRET-OUTPUT; sleep 30'),
      { cols: 80, rows: 24 },
      () => undefined,
    );
    let screen = '';
    session.attach({
      reset: (text) => (screen += text),
      data: (text) => (screen += text),
      exit: () => undefined,
    });
    await vi.waitFor(() => {
      expect(screen).toContain('SECRET-OUTPUT');
    });
    const wire = Buffer.concat(seen);
    expect(wire.length).toBeGreaterThan(0);
    expect(wire.includes('SECRET-OUTPUT')).toBe(false);
    expect(wire.includes(ring.store.key)).toBe(false);
    expect(wire.includes(ring.store.key.toString('hex'))).toBe(false);
  });

  it('does not take a stall of the app itself for a runtime that stopped answering', async () => {
    const { paths, key } = await startRuntime();
    const hidden = `${paths.socket}.real`;
    renameSync(paths.socket, hidden);
    // Holds what the runtime sends while `held` is set, to hand it over at a chosen moment.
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
    const app = await connect(paths.socket, key);
    const id = randomUUID() as TerminalSessionId;
    await app.spawner(id, shell('sleep 30'), { cols: 80, rows: 24 }, () => undefined);
    held = [];
    const answer = app.call({ op: 'screenText', id, count: 5 }, 300);
    await vi.waitFor(() => {
      expect(held?.length).toBeGreaterThan(0);
    });
    // The answer reaches the app's socket, then the app's own event loop is stuck past the
    // deadline before it reads it.
    // As after a stall, the next turn of the event loop finds the deadline passed and the answer
    // unread at once.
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
    const { paths, key } = await startRuntime();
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
    const app = await connect(paths.socket, key);
    const session = await app.spawner(
      randomUUID() as TerminalSessionId,
      shell('sleep 30'),
      { cols: 80, rows: 24 },
      () => undefined,
    );
    frozen = true;
    await expect(session.foregroundJob()).rejects.toThrow('stopped answering');
    expect(app.lost).toBe(true);
    // Its session reads as ended, so a quit goes on instead of waiting.
    expect(session.info.status.kind).toBe('exited');
    await session.end(100);
  }, 15_000);

  it('rotates the key on each connection, revoking the old one once the new one is stored', async () => {
    const { paths, key } = await startRuntime();
    const ring = keyring(key);
    const first = await connect(paths.socket, key, ring.storeKey);
    expect(ring.store.stored).toHaveLength(1);
    // The runtime forgets the old key once the app confirms it stored the new one.
    await vi.waitFor(async () => {
      await expect(connect(paths.socket, key)).rejects.toBeInstanceOf(RuntimeAuthError);
    });
    first.close();
    await expect(connect(paths.socket, ring.store.key)).resolves.toBeInstanceOf(RuntimeConnection);
  });

  it('keeps the old key valid when the app fails to store the new one', async () => {
    const { paths, key } = await startRuntime();
    const failing = () => Promise.reject(new Error('disk full'));
    const first = await connect(paths.socket, key, failing);
    first.close();
    await expect(connect(paths.socket, key)).resolves.toBeInstanceOf(RuntimeConnection);
  });

  it('gives control to the newest app and cuts the previous one off', async () => {
    const { paths, key } = await startRuntime();
    const ring = keyring(key);
    const first = await connect(paths.socket, ring.store.key, ring.storeKey);
    const lost = vi.fn();
    first.onLost(lost);
    await connect(paths.socket, ring.store.key, ring.storeKey);
    await vi.waitFor(() => {
      expect(lost).toHaveBeenCalled();
    });
    await expect(first.call({ op: 'shutdown' })).rejects.toThrow();
  });

  it('shows a session as ended when the runtime dies, instead of dropping it', async () => {
    const { server, paths, key } = await startRuntime();
    const connection = await connect(paths.socket, key);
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
    const { paths, key, exited } = await startRuntime(undefined, undefined, 100);
    const connection = await connect(paths.socket, key);
    expect(readIdentity(paths.identity)?.pid).toBe(process.pid);
    connection.close();
    await vi.waitFor(() => {
      expect(exited).toHaveBeenCalled();
    });
    expect(await probe(paths.socket)).toBe('dead');
    expect(readIdentity(paths.identity)).toBeUndefined();
  });

  it('stops every session when asked to stop everything', async () => {
    const { paths, key, exited } = await startRuntime();
    const connection = await connect(paths.socket, key);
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
    const { paths, key } = await startRuntime();
    const ring = keyring(key);
    const first = await connect(paths.socket, ring.store.key, ring.storeKey);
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

    const second = await connect(paths.socket, ring.store.key, ring.storeKey);
    const [adopted] = second.adoptServices();
    expect(adopted?.workspaceId).toBe(workspaceId);
    expect(adopted?.service.group).toBe(started.group);
    expect(adopted?.service.output).toContain('serving');
    expect(adopted?.service.exit).toBeUndefined();
    expect(second.adoptServices()).toEqual([]);
    expect(second.held).toBe(1);

    // The whole group stops, the background sleep too.
    await adopted!.service.stop({ graceMs: 1_000 });
    expect(groupAlive(started.group)).toBe(false);
    await expect(adopted!.service.exited).resolves.toMatchObject({ code: null });
    expect(second.held).toBe(0);
  });

  it('keep how a service ended while no app was there, past the idle wait, until an app takes it in', async () => {
    const { paths, key, exited } = await startRuntime(undefined, undefined, 100);
    const ring = keyring(key);
    const first = await connect(paths.socket, ring.store.key, ring.storeKey);
    const started = await first.startService(
      randomUUID() as WorkspaceId,
      service('sleep 0.3; echo bye; exit 3'),
    );
    first.close();
    expect(started.exit).toBeUndefined();
    await new Promise((resolve) => setTimeout(resolve, 800));
    expect(exited).not.toHaveBeenCalled();
    const second = await connect(paths.socket, ring.store.key, ring.storeKey);
    const [adopted] = second.adoptServices();
    expect(adopted?.service.output).toContain('bye');
    await expect(adopted!.service.exited).resolves.toEqual({ code: 3, signal: null });
    // Taken in: the runtime forgets it, and with nothing left it exits once the app is gone.
    await adopted!.service.stop();
    second.close();
    await vi.waitFor(() => {
      expect(exited).toHaveBeenCalled();
    });
  });

  it('hand the next app what a service writes and how it ends before the app takes it in', async () => {
    const { paths, key } = await startRuntime();
    const ring = keyring(key);
    const first = await connect(paths.socket, ring.store.key, ring.storeKey);
    await first.startService(
      randomUUID() as WorkspaceId,
      service('echo early; sleep 0.4; echo late; exit 4'),
    );
    first.close();
    const second = await connect(paths.socket, ring.store.key, ring.storeKey);
    await new Promise((resolve) => setTimeout(resolve, 900));
    const [adopted] = second.adoptServices();
    expect(adopted?.service.output).toContain('late');
    await expect(adopted!.service.exited).resolves.toEqual({ code: 4, signal: null });
  });

  it(
    'are never reported stopped by an app that can no longer reach the runtime',
    { timeout: 20_000 },
    async () => {
      const { paths, key } = await startRuntime();
      const ring = keyring(key);
      const first = await connect(paths.socket, ring.store.key, ring.storeKey);
      const started = await first.startService(randomUUID() as WorkspaceId, service('sleep 30'));
      // Another app takes over: this one's connection is cut, the service runs on.
      const second = await connect(paths.socket, ring.store.key, ring.storeKey);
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
    const key = randomBytes(32);
    const id = randomUUID();
    const info = { id, workspaceId: randomUUID(), group: 999_999, output: '', exit: null };
    const ready = JSON.stringify({
      t: 'ready',
      runtime: { pid: 1, protocol: 1, build: 'test', startedAt: 0 },
      sessions: [],
      services: [info],
      nextKey: randomBytes(32).toString('hex'),
    });
    const output = JSON.stringify({ t: 'serviceOutput', id, text: 'split line' });
    const server = createTlsServer({
      ...tlsOptions,
      pskCallback: (_socket, identity) => (identity === keyId(key) ? key : null),
    });
    server.on('secureConnection', (connection) => {
      connection.once('data', () => {
        // `ready` and half of the next message together, the rest a moment later.
        connection.write(`${ready}\n${output.slice(0, 10)}`);
        setTimeout(() => connection.write(`${output.slice(10)}\n`), 50);
      });
      connection.on('data', () => undefined);
      connection.on('error', () => undefined);
    });
    await new Promise<void>((resolve) => server.listen(socket, resolve));
    cleanups.push(() => new Promise((resolve) => server.close(resolve)));
    const connection = await connect(socket, key);
    const [adopted] = connection.adoptServices();
    await vi.waitFor(() => {
      expect(adopted?.service.output).toBe('split line');
    });
    expect(connection.lost).toBe(false);
  });

  it('keep an idle runtime alive while they run', async () => {
    const { paths, key, exited } = await startRuntime(undefined, undefined, 100);
    const connection = await connect(paths.socket, key);
    await connection.startService(randomUUID() as WorkspaceId, service('sleep 30'));
    connection.close();
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(exited).not.toHaveBeenCalled();
  });

  it('end with everything else when the app stops it all', async () => {
    const { paths, key, exited } = await startRuntime();
    const connection = await connect(paths.socket, key);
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
    const { paths, key } = await startRuntime();
    const second = new RuntimeServer({ paths, key, build: 'test' });
    expect(await second.start()).toBe(false);
    await expect(connect(paths.socket, key)).resolves.toBeInstanceOf(RuntimeConnection);
  });

  it('replaces a socket nobody answers on, and is private to the user', async () => {
    const dir = folder();
    const { socket } = runtimePaths(dir);
    const stale = await claimEndpoint(socket, () => undefined);
    if (stale === 'taken') throw new Error('expected a free socket');
    // A runtime killed without cleaning up: its socket file stays, and refuses connections.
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
    // The stale runtime's release must not remove its successor's socket.
    stale.release();
    expect(await probe(socket)).toBe('live');
  });
});
