import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  chmodSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { createConnection, createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { z } from 'zod';
import { exists, statFields } from '../process/inspect';
import { protocolVersion, type RuntimeIdentity } from './protocol';

export interface RuntimePaths {
  readonly dir: string;
  readonly socket: string;
  readonly identity: string;
  readonly log: string;
}

/** Linux allows 108 bytes for a socket path and macOS 104, both counting the final NUL. */
const maxSocketPath = 100;

export function runtimePaths(dir: string, protocol = protocolVersion): RuntimePaths {
  let socketDir = dir;
  const name = `runtime-v${protocol}.sock`;
  if (Buffer.byteLength(join(socketDir, name)) > maxSocketPath) {
    // Long user data path: a private folder in the user's runtime folder, which nothing cleans by age.
    const hash = createHash('sha256').update(dir).digest('hex').slice(0, 16);
    const xdg = process.env['XDG_RUNTIME_DIR'];
    const base = xdg && isAbsolute(xdg) ? xdg : tmpdir();
    socketDir = join(base, `disnodo-${process.getuid?.() ?? 'user'}-${hash}`);
  }
  return {
    dir,
    socket: join(socketDir, name),
    identity: join(dir, `runtime-v${protocol}.json`),
    log: join(dir, 'runtime.log'),
  };
}

/** Refuses a symlink or another user's folder, which could hand the socket to someone else. */
export function preparePrivateDir(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = lstatSync(dir);
  if (!stat.isDirectory()) throw new Error(`${dir} is not a folder`);
  const uid = process.getuid?.();
  if (uid !== undefined && stat.uid !== uid) throw new Error(`${dir} belongs to another user`);
  if ((stat.mode & 0o077) !== 0) chmodSync(dir, 0o700);
}

/**
 * The app trusts whatever answers on the socket, so it connects only to this user's socket in a
 * folder only this user can enter: the long-path fallback folder sits under a shared tmpdir.
 */
export function assertPrivateSocket(socketPath: string): void {
  const uid = process.getuid?.();
  if (uid === undefined) return;
  const dir = lstatSync(dirname(socketPath));
  if (!dir.isDirectory() || dir.uid !== uid || (dir.mode & 0o077) !== 0) {
    throw new Error(`${dirname(socketPath)} is not a folder only this user can enter`);
  }
  const socket = lstatSync(socketPath);
  if (!socket.isSocket() || socket.uid !== uid) {
    throw new Error(`${socketPath} is not this user's socket`);
  }
}

type Liveness = 'live' | 'dead' | 'unknown';

/** A timeout is 'unknown', never dead: replacing a slow runtime's socket would cut its sessions off. */
export function probe(socketPath: string, timeoutMs = 2_000): Promise<Liveness> {
  return new Promise((resolve) => {
    const socket = createConnection(socketPath);
    const timer = setTimeout(() => {
      socket.destroy();
      resolve('unknown');
    }, timeoutMs);
    socket.once('connect', () => {
      clearTimeout(timer);
      socket.destroy();
      resolve('live');
    });
    socket.once('error', (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      resolve(error.code === 'ECONNREFUSED' || error.code === 'ENOENT' ? 'dead' : 'unknown');
    });
  });
}

interface ClaimedEndpoint {
  readonly server: Server;
  readonly release: () => void;
}

/** Replaces only a dead socket. Racing runtimes may both replace it; the loser is unreachable and exits once idle. */
export async function claimEndpoint(
  socketPath: string,
  onConnection: (socket: Socket) => void,
): Promise<ClaimedEndpoint | 'taken'> {
  const dir = join(socketPath, '..');
  preparePrivateDir(dir);
  const privatePath = `${socketPath}.${process.pid}.${randomBytes(4).toString('hex')}`;
  const server = createServer(onConnection);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(privatePath, () => {
      server.off('error', reject);
      resolve();
    });
  });
  chmodSync(privatePath, 0o600);
  // Taken before the socket moves: another runtime's could be in its place by the time it has.
  const { ino } = statSync(privatePath);
  try {
    linkSync(privatePath, socketPath);
    unlinkSync(privatePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    if ((await probe(socketPath)) !== 'dead') {
      server.close();
      tryUnlink(privatePath);
      return 'taken';
    }
    renameSync(privatePath, socketPath);
  }
  return {
    server,
    release: () => {
      try {
        if (statSync(socketPath).ino === ino) unlinkSync(socketPath);
      } catch {
        // Already gone.
      }
    },
  };
}

const identity = z.object({
  pid: z.number().int().positive(),
  protocol: z.number().int(),
  build: z.string(),
  startedAt: z.number(),
  /** Kernel start time, so a reused pid is not taken for the runtime. */
  ticks: z.number().optional(),
});

export function writeIdentity(path: string, runtime: RuntimeIdentity): void {
  const temp = `${path}.${process.pid}`;
  const ticks = startTicks(process.pid);
  writeFileSync(temp, JSON.stringify({ ...runtime, ...(ticks !== undefined && { ticks }) }), {
    mode: 0o600,
  });
  renameSync(temp, path);
}

export function removeIdentity(path: string): void {
  if (readIdentity(path)?.pid === process.pid) tryUnlink(path);
}

export function readIdentity(path: string): RuntimeIdentity | undefined {
  const parsed = identityFile(path);
  if (!parsed || !exists(parsed.pid)) return undefined;
  const ticks = startTicks(parsed.pid);
  if (ticks !== undefined && parsed.ticks !== undefined && ticks !== parsed.ticks) return undefined;
  if (ticks === undefined && !looksLikeRuntime(parsed.pid)) return undefined;
  return {
    pid: parsed.pid,
    protocol: parsed.protocol,
    build: parsed.build,
    startedAt: parsed.startedAt,
  };
}

function identityFile(path: string): z.output<typeof identity> | undefined {
  try {
    return identity.parse(JSON.parse(readFileSync(path, 'utf8')));
  } catch {
    return undefined;
  }
}

/** True once per runtime that died without cleaning up. */
export function runtimeDiedHere(path: string): boolean {
  if (!identityFile(path) || readIdentity(path)) return false;
  tryUnlink(path);
  return true;
}

/** Without procfs (macOS), a reused pid is told apart only by running the runtime's script. */
function looksLikeRuntime(pid: number): boolean {
  try {
    const command = execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' });
    return command.includes('runtime.js');
  } catch {
    return false;
  }
}

/** Runtimes of other protocol versions that still run; their sessions are unreachable. */
export function otherRuntimes(dir: string): RuntimeIdentity[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names
    .filter(
      (name) => /^runtime-v\d+\.json$/.test(name) && name !== `runtime-v${protocolVersion}.json`,
    )
    .flatMap((name) => readIdentity(join(dir, name)) ?? []);
}

function startTicks(pid: number): number | undefined {
  try {
    const value = Number(statFields(readFileSync(`/proc/${pid}/stat`, 'utf8'))[19]);
    return Number.isFinite(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function tryUnlink(path: string): void {
  try {
    unlinkSync(path);
  } catch {
    // Already gone.
  }
}
