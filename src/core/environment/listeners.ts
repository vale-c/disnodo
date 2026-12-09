import { execFile } from 'node:child_process';
import { readdir, readFile, readlink } from 'node:fs/promises';
import { promisify } from 'node:util';

/** A TCP port that a process listens on, and the loopback address that reaches it. */
export interface Listener {
  readonly port: number;
  /** '127.0.0.1' or '::1'. */
  readonly host: string;
}

/** Processes whose sockets are listed: one process group, one session, or one process. */
type Holders = { readonly group: number } | { readonly session: number } | { readonly pid: number };

/**
 * The loopback-reachable TCP ports that processes in `group` listen on,
 * lowest first. A port held by a process outside the group never appears,
 * and neither does one the runtime itself listens on, which the group can
 * only have inherited. So a page found here is the group's own. Linux reads
 * procfs; macOS asks lsof, which is untested.
 */
export function ownedListeners(group: number): Promise<Listener[]> {
  return heldListeners({ group });
}

/**
 * The loopback-reachable TCP ports that processes in the session `session` listen on, lowest
 * first: what a terminal's shell and every job it started serve, since a shell puts each job in
 * a process group of its own but keeps them in its session. The runtime's own ports never show.
 */
export function sessionListeners(session: number): Promise<Listener[]> {
  return heldListeners({ session });
}

async function heldListeners(holders: Holders): Promise<Listener[]> {
  const [listeners, inherited] = await Promise.all([
    listenersOf(holders),
    listenersOf({ pid: process.pid }),
  ]);
  const runtimePorts = new Set(inherited.map((listener) => listener.port));
  const byPort = new Map<number, Listener>();
  // Prefer IPv4 when a port is open on both families.
  for (const listener of listeners) {
    if (runtimePorts.has(listener.port)) continue;
    const known = byPort.get(listener.port);
    if (!known || (known.host === '::1' && listener.host === '127.0.0.1')) {
      byPort.set(listener.port, listener);
    }
  }
  return [...byPort.values()].sort((a, b) => a.port - b.port);
}

function listenersOf(holders: Holders): Promise<Listener[]> {
  return process.platform === 'linux' ? procfsListeners(holders) : lsofListeners(holders);
}

async function procfsListeners(holders: Holders): Promise<Listener[]> {
  const pids =
    'pid' in holders
      ? [holders.pid]
      : 'group' in holders
        ? await processesWith('group', holders.group)
        : await processesWith('session', holders.session);
  const inodes = new Set((await Promise.all(pids.map(socketInodes))).flat());
  if (inodes.size === 0) return [];
  const listeners: Listener[] = [];
  for (const [file, family] of [
    ['/proc/net/tcp', 4],
    ['/proc/net/tcp6', 6],
  ] as const) {
    let table: string;
    try {
      table = await readFile(file, 'utf8');
    } catch {
      continue;
    }
    for (const socket of parseTcpTable(table, family)) {
      if (inodes.has(socket.inode)) listeners.push(socket.listener);
    }
  }
  return listeners;
}

/** The inodes of the sockets `pid` has open, or none once it has exited. */
async function socketInodes(pid: number): Promise<string[]> {
  let fds: string[];
  try {
    fds = await readdir(`/proc/${pid}/fd`);
  } catch {
    return [];
  }
  const targets = await Promise.all(
    // A descriptor closed meanwhile has no target.
    fds.map((fd) => readlink(`/proc/${pid}/fd/${fd}`).catch(() => '')),
  );
  return targets
    .filter((target) => target.startsWith('socket:['))
    .map((target) => target.slice(8, -1));
}

/**
 * PIDs whose process group or session is `id`, from each /proc/<pid>/stat. Read
 * concurrently: one read after another takes tens of milliseconds on a
 * desktop with a few hundred processes.
 */
async function processesWith(field: 'group' | 'session', id: number): Promise<number[]> {
  const pids = (await readdir('/proc')).filter((entry) => /^\d+$/.test(entry)).map(Number);
  const ids = await Promise.all(pids.map((pid) => statField(pid, field)));
  return pids.filter((_, index) => ids[index] === id);
}

async function statField(pid: number, field: 'group' | 'session'): Promise<number | undefined> {
  try {
    const stat = await readFile(`/proc/${pid}/stat`, 'utf8');
    // The command name is in parentheses and may contain anything, spaces included. After it
    // come the state, the parent, the process group and the session.
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    return Number(fields[field === 'group' ? 2 : 3]);
  } catch {
    // Exited meanwhile.
    return undefined;
  }
}

/**
 * Listening sockets in a /proc/net/tcp or tcp6 table, with the loopback
 * address that reaches each. Sockets bound to other addresses are left out.
 */
export function parseTcpTable(
  table: string,
  family: 4 | 6,
): { readonly inode: string; readonly listener: Listener }[] {
  const sockets: { inode: string; listener: Listener }[] = [];
  for (const line of table.split('\n').slice(1)) {
    const fields = line.trim().split(/\s+/);
    const [local, state, inode] = [fields[1], fields[3], fields[9]];
    // 0A is TCP_LISTEN.
    if (local === undefined || inode === undefined || state !== '0A') continue;
    const [address = '', portHex = ''] = local.split(':');
    const host = loopbackHost(address, family);
    if (host) sockets.push({ inode, listener: { port: parseInt(portHex, 16), host } });
  }
  return sockets;
}

/** The kernel prints addresses as 32-bit words in host byte order. */
function loopbackHost(address: string, family: 4 | 6): string | undefined {
  const any = /^0+$/.test(address);
  if (family === 4) {
    if (any || address === '0100007F' || address === '7F000001') return '127.0.0.1';
    return undefined;
  }
  if (any) return '::1';
  if (
    address === '00000000000000000000000001000000' ||
    address === '00000000000000000000000000000001'
  ) {
    return '::1';
  }
  // IPv4-mapped 127.0.0.1 or 0.0.0.0, as ::ffff:a.b.c.d.
  if (/^0000000000000000FFFF0000(0100007F|00000000)$/.test(address)) return '127.0.0.1';
  return undefined;
}

const execFileAsync = promisify(execFile);

/** The processes of a session, from pgrep, where there is no procfs. */
async function sessionProcesses(session: number): Promise<number[]> {
  try {
    const { stdout } = await execFileAsync('pgrep', ['-s', String(session)], { timeout: 2_000 });
    return stdout.split('\n').filter(Boolean).map(Number);
  } catch {
    // pgrep exits 1 when it finds nothing.
    return [];
  }
}

async function lsofListeners(holders: Holders): Promise<Listener[]> {
  let selector: string[];
  if ('pid' in holders) selector = ['-p', String(holders.pid)];
  else if ('group' in holders) selector = ['-g', String(holders.group)];
  else {
    // lsof selects no session, so its processes are found first.
    const pids = await sessionProcesses(holders.session);
    if (pids.length === 0) return [];
    selector = ['-p', pids.join(',')];
  }
  let output: string;
  try {
    ({ stdout: output } = await execFileAsync(
      'lsof',
      ['-nP', '-a', ...selector, '-iTCP', '-sTCP:LISTEN', '-Fn'],
      { timeout: 2_000 },
    ));
  } catch {
    // lsof exits 1 when it finds nothing.
    return [];
  }
  const listeners: Listener[] = [];
  for (const line of output.split('\n')) {
    const match = /^n(.*):(\d+)$/.exec(line);
    if (!match) continue;
    const [, address = '', port = ''] = match;
    const host =
      address === '*' || address === '127.0.0.1' || address === '0.0.0.0'
        ? '127.0.0.1'
        : address === '[::1]' || address === '[::]'
          ? '::1'
          : undefined;
    if (host) listeners.push({ port: Number(port), host });
  }
  return listeners;
}
