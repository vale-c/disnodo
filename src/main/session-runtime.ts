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
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { app, safeStorage } from 'electron';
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
import { keyLength, protocolVersion, type RuntimeIdentity } from '../core/runtime/protocol';
import { RuntimeAuthError, RuntimeConnection } from '../core/runtime/runtime-client';
import { spawnLocal, type SessionSpawner } from '../core/terminal/terminal-host';

/**
 * Why sessions cannot outlive the app here, or undefined when they can. Reconnecting after a
 * restart needs the runtime's key kept where only this app reads it: the system keychain.
 */
export async function persistenceUnavailable(): Promise<string | undefined> {
  if (process.platform === 'win32') return 'Not available on Windows yet.';
  if (insecureKeysForTests()) return undefined;
  if (!(await safeStorage.isAsyncEncryptionAvailable())) return 'No system keychain is available.';
  // On Linux, the backend Chromium reports is not what encrypts: it uses a keyring that runs even
  // with its plain-text store selected, and its built-in key when none answers, whatever is
  // selected. Only an encryption shows which.
  const sealed = await safeStorage.encryptStringAsync('disnodo').catch(() => undefined);
  if (!sealed || !sealedByKeyring(sealed)) {
    return 'No system keyring (such as GNOME Keyring or KWallet) is running and unlocked.';
  }
  return undefined;
}

/**
 * Whether `sealed` was encrypted with a key a keyring holds. On Linux Chromium marks those `v11`;
 * `v10` is its built-in key, no better than plain text.
 */
function sealedByKeyring(sealed: Buffer): boolean {
  return process.platform !== 'linux' || sealed.subarray(0, 3).toString('latin1') === 'v11';
}

/**
 * End-to-end tests run where no keyring is: the key is then kept unencrypted. Honoured only by an
 * unpackaged build, with the isolated user data folder the test harness sets.
 */
function insecureKeysForTests(): boolean {
  return (
    !app.isPackaged &&
    process.env['DISNODO_TEST_INSECURE_RUNTIME_KEY'] === '1' &&
    process.env['DISNODO_USER_DATA_DIR'] !== undefined
  );
}

/** The runtime's key at rest: encrypted by the system keychain, readable only by this user. */
class KeyFile {
  readonly #path: string;

  constructor(dir: string) {
    this.#path = join(dir, `runtime-v${protocolVersion}.key`);
  }

  async load(): Promise<Buffer | undefined> {
    let stored: Buffer;
    try {
      stored = readFileSync(this.#path);
    } catch {
      return undefined;
    }
    if (!insecureKeysForTests() && !sealedByKeyring(stored)) {
      console.error('[runtime] the stored key was not encrypted by a keyring');
      return undefined;
    }
    try {
      const hex = insecureKeysForTests()
        ? stored.toString('utf8')
        : (await safeStorage.decryptStringAsync(stored)).result;
      const key = Buffer.from(hex, 'hex');
      return key.length === keyLength ? key : undefined;
    } catch (error) {
      console.error('[runtime] the stored key cannot be read', error);
      return undefined;
    }
  }

  async save(key: Buffer): Promise<void> {
    const hex = key.toString('hex');
    const stored = insecureKeysForTests()
      ? Buffer.from(hex)
      : await safeStorage.encryptStringAsync(hex);
    if (!insecureKeysForTests() && !sealedByKeyring(stored)) {
      throw new Error('No system keyring encrypted the key.');
    }
    const temp = `${this.#path}.${process.pid}`;
    writeFileSync(temp, stored, { mode: 0o600 });
    renameSync(temp, this.#path);
  }
}

export interface SessionRuntimeOptions {
  /** The app's user data folder; the runtime keeps its socket, identity, key and log in it. */
  readonly userData: string;
  /** This build, e.g. `0.4.0+abc1234`. A runtime of another build is replaced once idle. */
  readonly build: string;
  /** The built runtime entry point, `out/main/runtime.js`. */
  readonly script: string;
}

/** A runtime that runs but this app cannot control: started by an older version, or keyless. */
export interface UnreachableRuntime {
  readonly runtime: RuntimeIdentity;
  readonly why: 'older-version' | 'key-mismatch' | 'unresponsive';
}

/**
 * Finds, starts, upgrades and stops the persistent session runtime for the main process. The
 * runtime is a detached process, so sessions it holds outlive a quit, a crash or an update of
 * the app. Only this app, holding the key, can control it.
 */
export class SessionRuntime {
  readonly #options: SessionRuntimeOptions;
  readonly #paths: RuntimePaths;
  readonly #keys: KeyFile;
  #connection: RuntimeConnection | undefined;
  #connecting: Promise<RuntimeConnection> | undefined;
  readonly #lostListeners = new Set<(reason: string) => void>();
  /** Said once a run: the runtime could not be used, so new sessions run in the app. */
  #onUnavailable: ((reason: string) => void) | undefined;
  #saidUnavailable = false;
  /** Gets the sessions each new connection finds, so none the runtime holds goes unseen. */
  #onConnected: ((connection: RuntimeConnection) => void) | undefined;
  /** The app is quitting: a connection lost now is expected, not news. */
  #quitting = false;

  constructor(options: SessionRuntimeOptions) {
    this.#options = options;
    const dir = join(options.userData, 'runtime');
    this.#paths = runtimePaths(dir);
    this.#keys = new KeyFile(dir);
  }

  /**
   * Connects to the runtime left by an earlier run, if one runs. Resolves undefined when there is
   * none, and the runtimes found that this app cannot control, so it can say so.
   */
  async reconnect(): Promise<{
    readonly connection?: RuntimeConnection;
    readonly unreachable: readonly UnreachableRuntime[];
    /** A runtime stopped without cleaning up while the app was closed: its sessions ended. */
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
    const key = await this.#keys.load();
    try {
      if (!key) throw new RuntimeAuthError('No key is stored for the running runtime.');
      return { connection: await this.#open(key), unreachable, died: false };
    } catch (error) {
      console.error('[runtime] reconnecting to the session runtime failed', error);
      const runtime = readIdentity(this.#paths.identity);
      if (runtime) {
        unreachable.push({
          runtime,
          why: error instanceof RuntimeAuthError ? 'key-mismatch' : 'unresponsive',
        });
      }
      return { unreachable, died: false };
    }
  }

  /**
   * Starts sessions in the runtime, starting or upgrading the runtime first when needed. Where the
   * runtime cannot be used, the session runs in the app instead, and that is said once.
   */
  readonly spawner: SessionSpawner = async (id, spec, size, onChange) => {
    let connection: RuntimeConnection;
    try {
      connection = await this.#ensure();
    } catch (error) {
      this.#unavailable(error);
      return spawnLocal(id, spec, size, onChange);
    }
    return connection.spawner(id, spec, size, onChange);
  };

  /**
   * Starts a recipe's service in the runtime, like a session. A runtime built before it could run
   * services, which still holds sessions, leaves the service to the app.
   */
  readonly serviceStarter: ServiceStarter = async (workspaceId, spec) => {
    let connection: RuntimeConnection;
    try {
      connection = await this.#ensure();
    } catch (error) {
      this.#unavailable(error);
      return startLocalService(workspaceId, spec);
    }
    if (!connection.runsServices) return startLocalService(workspaceId, spec);
    return connection.startService(workspaceId, spec);
  };

  /** Called once when new sessions start in the app because the runtime cannot be used. */
  onUnavailable(listener: (reason: string) => void): void {
    this.#onUnavailable = listener;
  }

  /** Called when the runtime stops while the app still uses it. */
  onLost(listener: (reason: string) => void): void {
    this.#lostListeners.add(listener);
  }

  /**
   * Called with every connection made, at startup and after one was lost, so the sessions the
   * runtime holds are taken in again.
   */
  onConnected(listener: (connection: RuntimeConnection) => void): void {
    this.#onConnected = listener;
  }

  /** From here on the app is quitting: losing the runtime is expected and not reported. */
  prepareToQuit(): void {
    this.#quitting = true;
  }

  /** Leaves the runtime and its sessions running, for the next run of the app. */
  disconnect(): void {
    this.#connection?.close();
    this.#connection = undefined;
  }

  /**
   * Ends every session the runtime holds, and the runtime. One that does not answer is ended by
   * signal: it is Disnodo's, and nothing it ran may outlive a stop of everything.
   */
  async stopAll(): Promise<void> {
    this.#quitting = true;
    const connection = this.#connection;
    this.#connection = undefined;
    await connection?.shutdown();
    const left = readIdentity(this.#paths.identity);
    if (left) await this.#terminate(left);
  }

  /** Ends a runtime this app cannot control, after checking the process is still that runtime. */
  async stopUnreachable(runtime: RuntimeIdentity): Promise<void> {
    await this.#terminate(runtime);
  }

  /**
   * SIGTERM, on which the runtime hangs up its sessions and exits; then, if its event loop is
   * stuck and it never acts on that, SIGKILL. Each signal goes only to the process the identity
   * file still names, started when it says.
   */
  async #terminate(runtime: RuntimeIdentity, graceMs = 3_000): Promise<void> {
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

  #unavailable(error: unknown): void {
    const reason = error instanceof Error ? error.message : String(error);
    console.error('[runtime] the session runtime cannot be used:', reason);
    if (!this.#saidUnavailable) {
      this.#saidUnavailable = true;
      this.#onUnavailable?.(reason);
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
    const liveness = await probe(this.#paths.socket);
    if (liveness !== 'dead') {
      const key = await this.#keys.load();
      if (!key) throw new Error('A session runtime runs that this app has no key for.');
      return this.#open(key);
    }
    // Its socket was removed but it runs: starting another would leave its sessions unreachable
    // for good, and overwrite the key that could still reach them.
    if (readIdentity(this.#paths.identity)) {
      throw new Error('A session runtime runs whose socket is gone.');
    }
    preparePrivateDir(this.#paths.dir);
    const key = randomBytes(keyLength);
    await this.#keys.save(key);
    await this.#launch(key);
    return this.#open(key);
  }

  async #open(key: Buffer): Promise<RuntimeConnection> {
    const connection = await RuntimeConnection.connect({
      socket: this.#paths.socket,
      key,
      storeKey: (next) => this.#keys.save(next),
    });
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
      return this.#ensure();
    }
    this.#onConnected?.(connection);
    return connection;
  }

  /**
   * Starts the runtime detached from the app: its own session and process group, and on Linux
   * its own systemd scope, so a quit, a crash, or the out-of-memory killer ending the app's
   * scope leaves it running. The key goes in on stdin and nowhere else.
   */
  async #launch(key: Buffer): Promise<void> {
    const command = runtimeCommand(this.#options, this.#paths);
    const attempts = command.scoped
      ? [command, runtimeCommand(this.#options, this.#paths, false)]
      : [command];
    let lastError: unknown;
    for (const attempt of attempts) {
      try {
        await startDetached(attempt, key, this.#paths);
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

/** The private AppImage the runtime becomes, once it has closed what the app left open. */
const handOffVariable = 'DISNODO_RUNTIME_EXEC';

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
  // Only this app asks for a hand-off, never an environment it inherited.
  delete env['DISNODO_RUNTIME_EXEC'];
  const appImage = process.env['APPIMAGE'];
  if (process.platform === 'linux' && appImage) {
    // The window's AppImage mount ends with the app, and anything still running from it then
    // crashes. A private copy of the AppImage gives the runtime a mount of its own, which a
    // replaced or updated AppImage file does not touch. The runtime starts from the app's own
    // executable only to close what the app left open, then becomes that copy: a descriptor
    // inherited by the copy's mount would hold the app's mount, and its process, for as long
    // as the runtime runs.
    env[handOffVariable] = privateAppImage(appImage, paths, options.build);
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

/** Copies the AppImage once per build, as a reflink where the file system allows. */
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

/** Old logs beyond this are dropped when the runtime starts. */
const maxLogBytes = 2 * 1024 * 1024;

async function startDetached(
  command: RuntimeCommand,
  key: Buffer,
  paths: RuntimePaths,
): Promise<void> {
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
    stdio: ['pipe', log, log],
    env: { ...command.env, DISNODO_RUNTIME_INHERITED: JSON.stringify(inherited) },
    cwd: homedir(),
  });
  closeSync(log);
  child.stdin?.end(`${key.toString('hex')}\n`);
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
