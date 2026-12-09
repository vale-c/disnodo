import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TerminalSessionId, TerminalSessionInfo } from '@shared/terminal';
import type { WorkspaceId } from '@shared/workspace';
import { claimEndpoint, probe, readIdentity, runtimePaths } from './endpoint';
import { RuntimeAuthError, RuntimeConnection } from './runtime-client';
import { RuntimeServer } from './runtime-server';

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

  it('refuses to talk to a socket that cannot prove it holds the key', async () => {
    const dir = folder();
    const socket = join(dir, 'impostor.sock');
    const received: string[] = [];
    const impostor: Server = createServer((connection) => {
      connection.on('data', (chunk) => {
        received.push(chunk.toString());
        connection.write(
          `${JSON.stringify({ t: 'challenge', protocol: 1, nonce: 'a'.repeat(64), proofs: ['b'.repeat(64)] })}\n`,
        );
      });
    });
    await new Promise<void>((resolve) => impostor.listen(socket, resolve));
    cleanups.push(() => new Promise((resolve) => impostor.close(resolve)));
    await expect(connect(socket, randomBytes(32))).rejects.toBeInstanceOf(RuntimeAuthError);
    // It got a nonce and nothing that proves or reveals the key.
    expect(received.join('')).not.toMatch(/"auth"/);
  });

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
