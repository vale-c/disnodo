import { execFile, execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { promisify } from 'node:util';

/** Arguments (procfs), one joined line (`ps`), or why there are none; `unreadable` means the process may still be there. */
export type LaunchRead = 'exited' | 'unreadable' | readonly string[] | { readonly command: string };

interface ProcessStat {
  readonly ppid: number;
  readonly pgrp: number;
  readonly tpgid: number;
}

const procfs = process.platform === 'linux';
/** A hung `ps` must not stall the main process. */
const psTimeoutMs = 1_000;

/** `useProcfs` is false only to test the `ps` reading on Linux. */
export function launchArguments(pid: number, useProcfs = procfs): LaunchRead {
  if (!useProcfs) {
    const read = ps(pid);
    if (read === undefined) return exists(pid) ? 'unreadable' : 'exited';
    // macOS ps shows "(name)" when it could not read the arguments, mid-exec say.
    return /^\(.*\)$/.test(read.command) ? 'unreadable' : { command: read.command };
  }
  try {
    const text = readFileSync(`/proc/${pid}/cmdline`, 'utf8');
    // Arguments end with NUL; a zombie has none.
    return text === '' ? [] : (text.endsWith('\0') ? text.slice(0, -1) : text).split('\0');
  } catch (error) {
    // Only a missing process has exited; EMFILE and the like say nothing.
    const code = error instanceof Error && 'code' in error ? error.code : undefined;
    return code === 'ENOENT' || code === 'ESRCH' ? 'exited' : 'unreadable';
  }
}

export function processStat(pid: number, useProcfs = procfs): ProcessStat | undefined {
  if (!useProcfs) return ps(pid)?.stat;
  try {
    const fields = statFields(readFileSync(`/proc/${pid}/stat`, 'utf8'));
    return { ppid: Number(fields[1]), pgrp: Number(fields[2]), tpgid: Number(fields[5]) };
  } catch {
    return undefined;
  }
}

export function foregroundGroup(pid: number): number | undefined {
  const tpgid = processStat(pid)?.tpgid;
  return tpgid !== undefined && Number.isInteger(tpgid) && tpgid > 0 ? tpgid : undefined;
}

export function processGroupsAbove(leader: number, top: number): number[] | undefined {
  let stat = processStat(leader);
  if (stat === undefined) return undefined;
  const groups: number[] = [];
  // Bounded in case of a cycle through reused PIDs.
  for (let depth = 0; depth < 64; depth++) {
    if (stat.ppid === top || stat.ppid <= 1) break;
    stat = processStat(stat.ppid);
    if (stat === undefined) break;
    groups.push(stat.pgrp);
  }
  return groups;
}

/** A report reads one process several times in a row. */
const psCacheMs = 200;
const psCache = new Map<number, { readonly at: number; readonly read: PsRead | undefined }>();

interface PsRead {
  readonly stat: ProcessStat;
  readonly command: string;
}

function ps(pid: number): PsRead | undefined {
  const now = Date.now();
  const cached = psCache.get(pid);
  if (cached && now - cached.at < psCacheMs) return cached.read;
  const read = readPs(pid);
  if (psCache.size > 256) psCache.clear();
  psCache.set(pid, { at: now, read });
  return read;
}

function readPs(pid: number): PsRead | undefined {
  try {
    const out = execFileSync(
      '/bin/ps',
      ['-ww', '-o', 'ppid=,pgid=,tpgid=,command=', '-p', String(pid)],
      {
        encoding: 'utf8',
        timeout: psTimeoutMs,
        stdio: ['ignore', 'pipe', 'ignore'],
      },
    );
    const match = /^\s*(\d+)\s+(\d+)\s+(-?\d+)\s(.*)$/.exec(out.replace(/\n+$/, ''));
    if (!match) return undefined;
    const [, ppid, pgrp, tpgid, command = ''] = match;
    return {
      stat: { ppid: Number(ppid), pgrp: Number(pgrp), tpgid: Number(tpgid) },
      command: command.trim(),
    };
  } catch {
    return undefined;
  }
}

/** Live processes in group `pgid`, zombies excluded; undefined when `ps` fails (callers treat that as alive). */
export function liveGroupMembers(pgid: number): number | undefined {
  try {
    const out = execFileSync('/bin/ps', ['-A', '-o', 'pgid=,stat='], {
      encoding: 'utf8',
      timeout: psTimeoutMs,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return out
      .split('\n')
      .map((line) => line.trim().split(/\s+/))
      .filter(
        ([group, stat]) => Number(group) === pgid && stat !== undefined && !stat.startsWith('Z'),
      ).length;
  } catch {
    return undefined;
  }
}

interface TableRow {
  readonly pid: number;
  readonly ppid: number;
  readonly group: number;
  /** procfs only. */
  readonly session?: number;
}

/**
 * The live processes a terminal's shell `leader` started: its session, and the descendants that
 * left it, as agents' commands do. A program that daemonized out of both is not found. macOS `ps`
 * shows no session ids, so there the tree and its process groups stand in.
 */
export function startedBy(
  leader: number,
  table: readonly TableRow[] = procfs ? procfsTable() : psTable(),
): number[] {
  const children = new Map<number, number[]>();
  for (const row of table) children.set(row.ppid, [...(children.get(row.ppid) ?? []), row.pid]);
  const found = new Set(
    table
      .filter((row) => row.pid === leader || (procfs ? row.session : row.group) === leader)
      .map(({ pid }) => pid),
  );
  const queue = [...found];
  for (let pid = queue.pop(); pid !== undefined; pid = queue.pop()) {
    for (const child of children.get(pid) ?? []) {
      if (found.has(child)) continue;
      found.add(child);
      queue.push(child);
    }
  }
  if (!procfs) {
    const groups = new Set(table.filter((row) => found.has(row.pid)).map(({ group }) => group));
    for (const row of table) if (groups.has(row.group)) found.add(row.pid);
  }
  return [...found];
}

/** Zombies excluded where procfs tells them apart. */
export function stillLive(pids: readonly number[]): number[] {
  if (!procfs) return pids.filter(exists);
  return pids.filter((pid) => {
    try {
      return statFields(readFileSync(`/proc/${pid}/stat`, 'utf8'))[0] !== 'Z';
    } catch {
      return false;
    }
  });
}

function procfsTable(): TableRow[] {
  let entries: string[];
  try {
    entries = readdirSync('/proc');
  } catch {
    // Out of file descriptors, say: the hangup still goes out.
    return [];
  }
  return entries.flatMap((entry) => {
    if (!/^\d+$/.test(entry)) return [];
    try {
      const [state, ppid, group, session] = statFields(readFileSync(`/proc/${entry}/stat`, 'utf8'));
      if (state === 'Z') return [];
      return [
        { pid: Number(entry), ppid: Number(ppid), group: Number(group), session: Number(session) },
      ];
    } catch {
      // Exited since the listing.
      return [];
    }
  });
}

const psTableArgs = ['-A', '-o', 'pid=,ppid=,pgid=,stat='];

function psTable(): TableRow[] {
  try {
    return parsePsTable(
      execFileSync('/bin/ps', psTableArgs, {
        encoding: 'utf8',
        timeout: psTimeoutMs,
        stdio: ['ignore', 'pipe', 'ignore'],
      }),
    );
  } catch {
    return [];
  }
}

/** `startedBy` where `ps` stands in for procfs, without blocking the main process. */
export async function startedByPs(leader: number): Promise<number[]> {
  const { stdout } = await promisify(execFile)('/bin/ps', psTableArgs, { timeout: psTimeoutMs });
  return startedBy(leader, parsePsTable(stdout));
}

function parsePsTable(out: string): TableRow[] {
  return out.split('\n').flatMap((line) => {
    const [pid, ppid, group, stat] = line.trim().split(/\s+/);
    if (stat === undefined || stat.startsWith('Z')) return [];
    return [{ pid: Number(pid), ppid: Number(ppid), group: Number(group) }];
  });
}

/** Whether a process (or, given `-pgid`, a process group) exists; EPERM means it exists but is not ours. */
export function exists(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** /proc/<pid>/stat after the parenthesized command name, which may hold anything: state ppid pgrp session tty_nr tpgid ... */
export function statFields(stat: string): string[] {
  return stat.slice(stat.lastIndexOf(')') + 2).split(' ');
}

export function signalJobs(pids: readonly number[], name: NodeJS.Signals): void {
  for (const pid of pids) {
    try {
      process.kill(pid, name);
    } catch {
      // Gone already.
    }
  }
}
