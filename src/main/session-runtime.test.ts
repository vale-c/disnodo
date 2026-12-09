import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import type { TerminalSessionId } from '@shared/terminal';
import type { WorkspaceId } from '@shared/workspace';
import { probe, readIdentity, runtimePaths } from '../core/runtime/endpoint';
import { RuntimeConnection } from '../core/runtime/runtime-client';
import { RuntimeServer } from '../core/runtime/runtime-server';
import { SessionRuntime } from './session-runtime';

// The key is kept as plain text here, as in the end-to-end tests; nothing reaches Electron.
vi.mock('electron', () => ({ app: { isPackaged: false }, safeStorage: {} }));
vi.stubEnv('DISNODO_TEST_INSECURE_RUNTIME_KEY', '1');
vi.stubEnv('DISNODO_USER_DATA_DIR', '/unused');

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** A user data folder with a runtime of this build already serving it, under `key`. */
async function withRuntime(key: Buffer) {
  const userData = mkdtempSync(join(tmpdir(), 'rt-app-'));
  cleanups.push(() => {
    rmSync(userData, { recursive: true, force: true });
  });
  const dir = join(userData, 'runtime');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const paths = runtimePaths(dir);
  const server = new RuntimeServer({ paths, key, build: 'b', idleMs: 60_000 });
  expect(await server.start()).toBe(true);
  cleanups.push(() => server.stop(200));
  const keyFile = join(dir, 'runtime-v1.key');
  const runtime = new SessionRuntime({ userData, build: 'b', script: '/nowhere/runtime.js' });
  cleanups.push(() => {
    runtime.disconnect();
  });
  return { paths, keyFile, runtime };
}

const start = (runtime: SessionRuntime) =>
  runtime.spawner(
    randomUUID() as TerminalSessionId,
    {
      file: '/bin/sh',
      args: ['-c', 'sleep 30'],
      cwd: homedir(),
      env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin' },
      workspaceId: randomUUID() as WorkspaceId,
    },
    { cols: 80, rows: 24 },
    () => undefined,
  );

it('starts new sessions in the app, and says so once, when the runtime will not take its key', async () => {
  const { keyFile, runtime } = await withRuntime(randomBytes(32));
  // The app's stored key is not the runtime's: a reset keychain, or a copied profile.
  writeFileSync(keyFile, randomBytes(32).toString('hex'));
  expect((await runtime.reconnect()).unreachable.map(({ why }) => why)).toEqual(['key-mismatch']);
  const said = vi.fn();
  runtime.onUnavailable(said);
  const first = await start(runtime);
  const second = await start(runtime);
  cleanups.push(() => Promise.all([first.end(200), second.end(200)]));
  expect([first.persistent, second.persistent]).toEqual([false, false]);
  expect(said).toHaveBeenCalledTimes(1);
});

it('leaves a runtime whose socket was removed, and its key, alone', async () => {
  const key = randomBytes(32);
  const { paths, keyFile, runtime } = await withRuntime(key);
  writeFileSync(keyFile, key.toString('hex'));
  const app = await RuntimeConnection.connect({
    socket: paths.socket,
    key,
    storeKey: (next) => {
      writeFileSync(keyFile, next.toString('hex'));
      return Promise.resolve();
    },
  });
  await app.spawner(
    randomUUID() as TerminalSessionId,
    {
      file: '/bin/sh',
      args: ['-c', 'sleep 30'],
      cwd: homedir(),
      env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin' },
      workspaceId: randomUUID() as WorkspaceId,
    },
    { cols: 80, rows: 24 },
    () => undefined,
  );
  app.close();
  const stored = readFileSync(keyFile, 'utf8');
  unlinkSync(paths.socket);
  expect(await probe(paths.socket)).toBe('dead');
  expect(readIdentity(paths.identity)).toBeDefined();

  const found = await runtime.reconnect();
  expect(found.unreachable.map(({ why }) => why)).toEqual(['unresponsive']);
  const session = await start(runtime);
  cleanups.push(() => session.end(200));
  expect(session.persistent).toBe(false);
  expect(readFileSync(keyFile, 'utf8')).toBe(stored);
});

it('takes in again, on reconnecting, the sessions a lost connection showed as ended', async () => {
  const key = randomBytes(32);
  const { keyFile, runtime } = await withRuntime(key);
  writeFileSync(keyFile, key.toString('hex'));
  const connected = vi.fn();
  runtime.onConnected(connected);
  const session = await start(runtime);
  cleanups.push(() => session.end(200));
  expect(session.persistent).toBe(true);
  // The connection goes while the runtime keeps the session.
  runtime.connection?.close();
  const next = await start(runtime);
  cleanups.push(() => next.end(200));
  const ids = connected.mock.calls.map(([connection]) =>
    (connection as RuntimeConnection).initialSessions.map(({ id }) => id),
  );
  expect(ids).toEqual([[], [session.info.id]]);
});

it('keeps a runtime of another build that holds sessions, rather than replacing it', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'rt-app-'));
  cleanups.push(() => {
    rmSync(userData, { recursive: true, force: true });
  });
  const dir = join(userData, 'runtime');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const paths = runtimePaths(dir);
  const key = randomBytes(32);
  const server = new RuntimeServer({ paths, key, build: 'older', idleMs: 60_000 });
  expect(await server.start()).toBe(true);
  cleanups.push(() => server.stop(200));
  const keyFile = join(dir, 'runtime-v1.key');
  const app = await RuntimeConnection.connect({
    socket: paths.socket,
    key,
    storeKey: (next) => {
      writeFileSync(keyFile, next.toString('hex'));
      return Promise.resolve();
    },
  });
  const kept = await app.spawner(
    randomUUID() as TerminalSessionId,
    {
      file: '/bin/sh',
      args: ['-c', 'sleep 30'],
      cwd: homedir(),
      env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin' },
      workspaceId: randomUUID() as WorkspaceId,
    },
    { cols: 80, rows: 24 },
    () => undefined,
  );
  await new Promise((resolve) => setTimeout(resolve, 100));
  app.close();

  const runtime = new SessionRuntime({ userData, build: 'newer', script: '/nowhere/runtime.js' });
  cleanups.push(() => {
    runtime.disconnect();
  });
  const found = await runtime.reconnect();
  expect(found.connection?.runtime.build).toBe('older');
  expect(found.connection?.initialSessions.map(({ id }) => id)).toEqual([kept.info.id]);
  expect(readIdentity(paths.identity)?.pid).toBe(process.pid);
});

it('replaces an idle runtime of another build without waiting on itself', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'rt-app-'));
  cleanups.push(() => {
    rmSync(userData, { recursive: true, force: true });
  });
  const dir = join(userData, 'runtime');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const paths = runtimePaths(dir);
  const key = randomBytes(32);
  const server = new RuntimeServer({ paths, key, build: 'older', idleMs: 60_000 });
  expect(await server.start()).toBe(true);
  cleanups.push(() => server.stop(200));
  writeFileSync(join(dir, 'runtime-v1.key'), key.toString('hex'));
  // This build's runtime cannot start here, so the session runs in the app: what matters is
  // that the start ends at all once the idle older runtime is gone.
  const runtime = new SessionRuntime({ userData, build: 'newer', script: '/nowhere/runtime.js' });
  cleanups.push(() => {
    runtime.disconnect();
  });
  const session = await start(runtime);
  cleanups.push(() => session.end(200));
  expect(session.persistent).toBe(false);
  expect(await probe(paths.socket)).toBe('dead');
}, 20_000);
