import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

/** Arguments (procfs), one joined line (`ps`), or why there are none; `unreadable` means the process may still be there. */
export type LaunchRead = 'exited' | 'unreadable' | readonly string[] | { readonly command: string };

interface ProcessStat {
  readonly ppid: number;
  readonly pgrp: number;
  /** The foreground process group of the process's terminal. */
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
