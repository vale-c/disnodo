import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  closeSync,
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { startLocalService, type ServiceStarter } from '../core/process/owned-process';
import { inheritableDescriptors } from '../core/runtime/descriptors';
import {
  otherRuntimes,
  runtimeDiedHere,
  preparePrivateDir,
  probe,
  readIdentity,
  runtimePaths,
  type RuntimePaths,
} from '../core/runtime/endpoint';
import type { RuntimeIdentity } from '../core/runtime/protocol';
import { RuntimeConnection } from '../core/runtime/runtime-client';
import { spawnLocal, type SessionSpawner } from '../core/terminal/terminal-host';

export interface SessionRuntimeOptions {
  readonly userData: string;
  /** e.g. `0.4.0+abc1234`. A runtime of another build is replaced once idle. */
  readonly build: string;
  readonly script: string;
}

export interface UnreachableRuntime {
  readonly runtime: RuntimeIdentity;
  readonly why: 'older-version' | 'unresponsive';
}

/** A detached process, so its sessions outlive a quit, crash or update of the app. */
export class SessionRuntime {
  readonly #options: SessionRuntimeOptions;
  readonly #paths: RuntimePaths;
  #connection: RuntimeConnection | undefined;
  #connecting: Promise<RuntimeConnection> | undefined;
  readonly #lostListeners = new Set<(reason: string) => void>();
  #onUnavailable: ((reason: string) => void) | undefined;
  #saidUnavailable = false;
  #onConnected: ((connection: RuntimeConnection) => void) | undefined;
  /** A connection lost now is expected, not news. */
  #quitting = false;

  constructor(options: SessionRuntimeOptions) {
    this.#options = options;
    this.#paths = runtimePaths(join(options.userData, 'runtime'));
  }

  async reconnect(): Promise<{
    readonly connection?: RuntimeConnection;
    readonly unreachable: readonly UnreachableRuntime[];
    /** It stopped without cleaning up while the app was closed. */
    readonly died: boolean;
  }> {
    const unreachable: UnreachableRuntime[] = otherRuntimes(this.#paths.dir).map((runtime) => ({
      runtime,
      why: 'older-version',
    }));
    if ((await probe(this.#paths.socket)) === 'dead') {
      // Its socket is gone but the process runs: it holds sessions no app can reach.
      const orphan = readIdentity(this.#paths.identity);
      if (orphan) unreachable.push({ runtime: orphan, why: 'unresponsive' });
      return { unreachable, died: !orphan && runtimeDiedHere(this.#paths.identity) };
    }
    try {
      return { connection: await this.#open(), unreachable, died: false };
    } catch (error) {
      console.error('[runtime] reconnecting to the session runtime failed', error);
      const runtime = readIdentity(this.#paths.identity);
      if (runtime) unreachable.push({ runtime, why: 'unresponsive' });
      return { unreachable, died: false };
    }
  }

  /** Falls back to running the session in the app. */
  readonly spawner: SessionSpawner = async (id, spec, size, onChange) => {
    const connection = await this.#usable();
    return connection
      ? connection.spawner(id, spec, size, onChange)
      : spawnLocal(id, spec, size, onChange);
  };

  readonly serviceStarter: ServiceStarter = async (workspaceId, spec) => {
    const connection = await this.#usable();
    return connection
      ? connection.startService(workspaceId, spec)
      : startLocalService(workspaceId, spec);
  };

  onUnavailable(listener: (reason: string) => void): void {
    this.#onUnavailable = listener;
  }

  onLost(listener: (reason: string) => void): void {
    this.#lostListeners.add(listener);
  }

  onConnected(listener: (connection: RuntimeConnection) => void): void {
    this.#onConnected = listener;
  }

  prepareToQuit(): void {
    this.#quitting = true;
  }

  disconnect(): void {
    this.#connection?.close();
    this.#connection = undefined;
  }

  /** A runtime that does not answer, or an older build's, is killed: nothing Disnodo ran may outlive a stop of everything. */
  async stopAll(): Promise<void> {
    this.#quitting = true;
    const connection = this.#connection;
    this.#connection = undefined;
    await connection?.shutdown();
    const left = readIdentity(this.#paths.identity);
    if (left) await this.terminate(left);
    for (const older of otherRuntimes(this.#paths.dir)) await this.terminate(older);
  }

  /** Signals only the process an identity file still names, started when it says. */
  async terminate(runtime: RuntimeIdentity, graceMs = 3_000): Promise<void> {
    const still = () =>
      [readIdentity(this.#paths.identity), ...otherRuntimes(this.#paths.dir)].find(
        (found) => found?.pid === runtime.pid && found.startedAt === runtime.startedAt,
      );
    for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
      const current = still();
      if (!current) return;
      try {
        process.kill(current.pid, signal);
      } catch (error) {
        console.error('[runtime] stopping the session runtime failed', error);
        return;
      }
      const deadline = Date.now() + graceMs;
      while (still() && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    // Killed, it could not clean up after itself.
    runtimeDiedHere(this.#paths.identity);
  }

  async #usable(): Promise<RuntimeConnection | undefined> {
    try {
      return await this.#ensure();
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      console.error('[runtime] the session runtime cannot be used:', reason);
      if (!this.#saidUnavailable) {
        this.#saidUnavailable = true;
        this.#onUnavailable?.(reason);
      }
      return undefined;
    }
  }

  get connection(): RuntimeConnection | undefined {
    return this.#connection;
  }

  async #ensure(): Promise<RuntimeConnection> {
    const current = this.#connection;
    if (current && !current.lost) {
      // A runtime of another build is replaced, but only while it holds nothing.
      if (current.runtime.build === this.#options.build || current.held > 0) return current;
      console.log('[runtime] replacing an idle runtime of build', current.runtime.build);
      this.#connection = undefined;
      await current.shutdown();
    }
    this.#connecting ??= this.#start().finally(() => {
      this.#connecting = undefined;
    });
    return this.#connecting;
  }

  async #start(): Promise<RuntimeConnection> {
    if ((await probe(this.#paths.socket)) !== 'dead') return this.#open();
    // Its socket is gone but it runs: another would overwrite the identity file that stops it.
    if (readIdentity(this.#paths.identity)) {
      throw new Error('A session runtime runs whose socket is gone.');
    }
    preparePrivateDir(this.#paths.dir);
    await this.#launch();
    return this.#open();
  }

  async #open(): Promise<RuntimeConnection> {
    const connection = await RuntimeConnection.connect(this.#paths.socket);
    connection.onLost((reason) => {
      if (this.#connection !== connection) return;
      this.#connection = undefined;
      // A runtime that died is reported now, not again at the next start.
      runtimeDiedHere(this.#paths.identity);
      if (this.#quitting) return;
      for (const listener of this.#lostListeners) listener(reason);
    });
    this.#connection = connection;
    if (connection.runtime.build !== this.#options.build && connection.held === 0) {
      // Nothing to keep: start this build's runtime instead.
      this.#connection = undefined;
      await connection.shutdown();
      return this.#start();
    }
    this.#onConnected?.(connection);
    return connection;
  }

  /** Own session, process group and (on Linux) systemd scope, so the app's quit, crash or OOM kill leaves it running. */
  async #launch(): Promise<void> {
    const command = runtimeCommand(this.#options, this.#paths);
    const attempts = command.scoped
      ? [command, runtimeCommand(this.#options, this.#paths, false)]
      : [command];
    let lastError: unknown;
    for (const attempt of attempts) {
      try {
        await startDetached(attempt, this.#paths);
        return;
      } catch (error) {
        console.error('[runtime] starting the runtime failed:', error);
        lastError = error;
      }
    }
    throw lastError instanceof Error ? lastError : new Error('The session runtime did not start.');
  }
}

interface RuntimeCommand {
  readonly file: string;
  readonly args: readonly string[];
  readonly env: Record<string, string>;
  readonly scoped: boolean;
}

const systemdRun = ['/usr/bin/systemd-run', '/bin/systemd-run'].find((path) => existsSync(path));

function runtimeCommand(
  options: SessionRuntimeOptions,
  paths: RuntimePaths,
  scope = true,
): RuntimeCommand {
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    ELECTRON_RUN_AS_NODE: '1',
    DISNODO_RUNTIME_DIR: paths.dir,
    DISNODO_RUNTIME_BUILD: options.build,
  };
  // Only this app asks for a hand-off, never an inherited environment.
  delete env['DISNODO_RUNTIME_EXEC'];
  const appImage = process.env['APPIMAGE'];
  if (process.platform === 'linux' && appImage) {
    // The app's AppImage mount dies with the app, so the runtime re-execs from a private copy; an inherited descriptor would pin the app's mount.
    env['DISNODO_RUNTIME_EXEC'] = privateAppImage(appImage, paths, options.build);
  }
  const userManager =
    process.env['XDG_RUNTIME_DIR'] &&
    existsSync(join(process.env['XDG_RUNTIME_DIR'], 'systemd/private'));
  if (scope && process.platform === 'linux' && systemdRun && userManager) {
    const unit = `disnodo-runtime-${randomBytes(4).toString('hex')}`;
    return {
      file: systemdRun,
      args: [
        '--user',
        '--scope',
        '--collect',
        '--quiet',
        `--unit=${unit}`,
        '--',
        process.execPath,
        options.script,
      ],
      env,
      scoped: true,
    };
  }
  return { file: process.execPath, args: [options.script], env, scoped: false };
}

/** Once per build, as a reflink where the file system allows. */
function privateAppImage(appImage: string, paths: RuntimePaths, build: string): string {
  const dir = join(paths.dir, 'app');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const name = `disnodo-${build.replace(/[^\w.+-]/g, '_')}.AppImage`;
  const target = join(dir, name);
  const size = statSync(appImage).size;
  if (!existsSync(target) || statSync(target).size !== size) {
    const temp = `${target}.${process.pid}`;
    copyFileSync(appImage, temp, constants.COPYFILE_FICLONE);
    renameSync(temp, target);
  }
  // Copies of other builds go: a runtime still running from one keeps the file it opened.
  for (const other of readdirSync(dir)) {
    if (other !== name) rmSync(join(dir, other), { force: true });
  }
  return target;
}

const maxLogBytes = 2 * 1024 * 1024;

async function startDetached(command: RuntimeCommand, paths: RuntimePaths): Promise<void> {
  try {
    if (statSync(paths.log).size > maxLogBytes) renameSync(paths.log, `${paths.log}.old`);
  } catch {
    // No log yet.
  }
  const log = openSync(paths.log, 'a', 0o600);
  // Listed last, so it names what the child will hold, the log aside.
  const inherited = inheritableDescriptors([dirname(process.execPath), process.resourcesPath]);
  const child = spawn(command.file, [...command.args], {
    detached: true,
    stdio: ['ignore', log, log],
    env: { ...command.env, DISNODO_RUNTIME_INHERITED: JSON.stringify(inherited) },
    cwd: homedir(),
  });
  closeSync(log);
  child.unref();
  const exited = new Promise<number | null>((resolve) => {
    child.once('exit', (code) => {
      resolve(code);
    });
    child.once('error', () => {
      resolve(-1);
    });
  });
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if ((await probe(paths.socket, 500)) === 'live') return;
    const code = await Promise.race([
      exited,
      new Promise<'running'>((r) =>
        setTimeout(() => {
          r('running');
        }, 50),
      ),
    ]);
    if (code !== 'running')
      throw new Error(`The session runtime exited with code ${code} before listening.`);
  }
  throw new Error('The session runtime did not start listening in time.');
}
