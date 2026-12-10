import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

/**
 * What a process's arguments read as: each argument (procfs), one line with the arguments
 * joined by spaces (`ps`, where there is no procfs), or why there is nothing to compare.
 * `unreadable`: the read failed while the process may still be there, so it says nothing.
 */
export type LaunchRead = 'exited' | 'unreadable' | readonly string[] | { readonly command: string };

/** The process fields agent verification and foreground jobs need. */
export interface ProcessStat {
  readonly ppid: number;
  readonly pgrp: number;
  /** The foreground process group of the terminal the process controls. */
  readonly tpgid: number;
}

const procfs = process.platform === 'linux';
/** `ps` answers in milliseconds; a hung one must not stall the main process. */
const psTimeoutMs = 1_000;

/** The arguments `pid` runs with now. `useProcfs` is false only to test the `ps` reading on Linux. */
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
    // Only a missing process has exited. Too many open files, say, would end the agent's credit for nothing.
    const code = error instanceof Error && 'code' in error ? error.code : undefined;
    return code === 'ENOENT' || code === 'ESRCH' ? 'exited' : 'unreadable';
  }
}

/** `pid`'s parent, group and terminal foreground group; undefined when it cannot be read. */
export function processStat(pid: number, useProcfs = procfs): ProcessStat | undefined {
  if (!useProcfs) return ps(pid)?.stat;
  try {
    const fields = statFields(readFileSync(`/proc/${pid}/stat`, 'utf8'));
    return { ppid: Number(fields[1]), pgrp: Number(fields[2]), tpgid: Number(fields[5]) };
  } catch {
    return undefined;
  }
}

/** A report reads the same process several times in a row; one `ps` serves them all. */
const psCacheMs = 200;
const psCache = new Map<number, { readonly at: number; readonly read: PsRead | undefined }>();

interface PsRead {
  readonly stat: ProcessStat;
  readonly command: string;
}

/** One process's fields and arguments from `ps`, wide and headerless; undefined on any failure. */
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

/**
 * How many processes in group `pgid` are alive, zombies left out; undefined when `ps`
 * fails, which callers treat as alive.
 */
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

/**
 * The /proc/<pid>/stat fields after the command name, which is parenthesized and may contain
 * anything, spaces included: state ppid pgrp session tty_nr tpgid ...
 */
export function statFields(stat: string): string[] {
  return stat.slice(stat.lastIndexOf(')') + 2).split(' ');
}
