import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import type { TerminalSessionId } from '@shared/terminal';
import type { WorkspaceId } from '@shared/workspace';
import { exists } from '../core/process/inspect';
import { probe, readIdentity, runtimePaths } from '../core/runtime/endpoint';
import { RuntimeConnection } from '../core/runtime/runtime-client';
import { RuntimeServer } from '../core/runtime/runtime-server';
import { SessionRuntime } from './session-runtime';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** A user data folder with a runtime of `build` already serving it. */
async function withRuntime(build = 'b') {
  const userData = mkdtempSync(join(tmpdir(), 'rt-app-'));
  cleanups.push(() => {
    rmSync(userData, { recursive: true, force: true });
  });
  const dir = join(userData, 'runtime');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const paths = runtimePaths(dir);
  const server = new RuntimeServer({ paths, build, idleMs: 60_000 });
  expect(await server.start()).toBe(true);
  cleanups.push(() => server.stop(200));
  return { userData, paths, runtime: sessionRuntime(userData, 'b') };
}

function sessionRuntime(userData: string, build: string) {
  const runtime = new SessionRuntime({ userData, build, script: '/nowhere/runtime.js' });
  cleanups.push(() => {
    runtime.disconnect();
  });
  return runtime;
}

const shell = {
  file: '/bin/sh',
  args: ['-c', 'sleep 30'],
  cwd: homedir(),
  env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin' },
};

const start = (runtime: SessionRuntime) =>
  runtime.spawner(
    randomUUID() as TerminalSessionId,
    { ...shell, workspaceId: randomUUID() as WorkspaceId },
    { cols: 80, rows: 24 },
    () => undefined,
  );

async function keepSession(socket: string) {
  const app = await RuntimeConnection.connect(socket);
  const session = await app.spawner(
    randomUUID() as TerminalSessionId,
    { ...shell, workspaceId: randomUUID() as WorkspaceId },
    { cols: 80, rows: 24 },
    () => undefined,
  );
  app.close();
  return session;
}

it('leaves a runtime whose socket was removed alone, and says once that sessions run in the app', async () => {
  const { paths, runtime } = await withRuntime();
  await keepSession(paths.socket);
  unlinkSync(paths.socket);
  expect(await probe(paths.socket)).toBe('dead');

  const found = await runtime.reconnect();
  expect(found.unreachable.map(({ why }) => why)).toEqual(['unresponsive']);
  const said = vi.fn();
  runtime.onUnavailable(said);
  const first = await start(runtime);
  const second = await start(runtime);
  cleanups.push(() => Promise.all([first.end(200), second.end(200)]));
  expect([first.persistent, second.persistent]).toEqual([false, false]);
  expect(said).toHaveBeenCalledTimes(1);
  expect(readIdentity(paths.identity)?.pid).toBe(process.pid);
});

it('reports a runtime of an older protocol, and stops it only when asked', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'rt-app-'));
  cleanups.push(() => {
    rmSync(userData, { recursive: true, force: true });
  });
  const dir = join(userData, 'runtime');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // Stands in for a runtime of protocol 1: a process named as one, recorded where one records itself.
  const old = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30_000)', 'runtime.js'], {
    stdio: 'ignore',
  });
  cleanups.push(() => old.kill('SIGKILL'));
  const pid = old.pid!;
  const identity = { pid, protocol: 1, build: 'older', startedAt: Date.now() };
  writeFileSync(runtimePaths(dir, 1).identity, JSON.stringify(identity));
  const runtime = sessionRuntime(userData, 'newer');

  const found = await runtime.reconnect();
  expect(found.connection).toBeUndefined();
  expect(found.unreachable).toEqual([{ runtime: identity, why: 'older-version' }]);
  expect(exists(pid)).toBe(true);

  await runtime.terminate({ ...identity, startedAt: identity.startedAt + 1 }, 200);
  expect(exists(pid)).toBe(true);
  await runtime.terminate(identity, 200);
  await vi.waitFor(() => {
    expect(old.exitCode ?? old.signalCode).toBe('SIGTERM');
  });
});

it('takes in again, on reconnecting, the sessions a lost connection showed as ended', async () => {
  const { runtime } = await withRuntime();
  const connected = vi.fn();
  runtime.onConnected(connected);
  const session = await start(runtime);
  cleanups.push(() => session.end(200));
  expect(session.persistent).toBe(true);
  runtime.connection?.close();
  const next = await start(runtime);
  cleanups.push(() => next.end(200));
  const ids = connected.mock.calls.map(([connection]) =>
    (connection as RuntimeConnection).initialSessions.map(({ id }) => id),
  );
  expect(ids).toEqual([[], [session.info.id]]);
});

it('keeps a runtime of another build that holds sessions, rather than replacing it', async () => {
  const { userData, paths } = await withRuntime('older');
  const kept = await keepSession(paths.socket);
  const runtime = sessionRuntime(userData, 'newer');
  const found = await runtime.reconnect();
  expect(found.connection?.runtime.build).toBe('older');
  expect(found.connection?.initialSessions.map(({ id }) => id)).toEqual([kept.info.id]);
  expect(readIdentity(paths.identity)?.pid).toBe(process.pid);
});

it('replaces an idle runtime of another build without waiting on itself', async () => {
  const { userData, paths } = await withRuntime('older');
  // This build's runtime cannot start here, so the session runs in the app: what matters is
  // that the start ends at all once the idle older runtime is gone.
  const runtime = sessionRuntime(userData, 'newer');
  const session = await start(runtime);
  cleanups.push(() => session.end(200));
  expect(session.persistent).toBe(false);
  expect(await probe(paths.socket)).toBe('dead');
}, 20_000);
