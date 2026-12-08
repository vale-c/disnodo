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
    const line = ps(pid, 'command=');
    return line === undefined ? (alive(pid) ? 'unreadable' : 'exited') : { command: line };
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
  if (!useProcfs) {
    const fields = ps(pid, 'ppid=,pgid=,tpgid=')?.trim().split(/\s+/).map(Number);
    if (fields?.length !== 3 || !fields.every(Number.isInteger)) return undefined;
    const [ppid = 0, pgrp = 0, tpgid = 0] = fields;
    return { ppid, pgrp, tpgid };
  }
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    // The fields after the parenthesized command: state ppid pgrp session tty_nr tpgid ...
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    return { ppid: Number(fields[1]), pgrp: Number(fields[2]), tpgid: Number(fields[5]) };
  } catch {
    return undefined;
  }
}

/** One process's `ps` line in `format`, wide and without a header; undefined on any failure. */
function ps(pid: number, format: string): string | undefined {
  try {
    const out = execFileSync('/bin/ps', ['-ww', '-o', format, '-p', String(pid)], {
      encoding: 'utf8',
      timeout: psTimeoutMs,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const line = out.replace(/\n+$/, '');
    return line === '' ? undefined : line;
  } catch {
    return undefined;
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return !(error instanceof Error && 'code' in error && error.code === 'ESRCH');
  }
}
