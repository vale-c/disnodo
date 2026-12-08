import { spawn } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { launchArguments, liveGroupMembers, processStat } from './inspect';

const children: ReturnType<typeof spawn>[] = [];
afterEach(() => {
  for (const child of children.splice(0)) child.kill('SIGKILL');
});

function sleeper() {
  const child = spawn('/bin/sh', ['-c', 'sleep 30; :', 'disnodo-probe'], {
    stdio: 'ignore',
    detached: true,
  });
  children.push(child);
  if (child.pid === undefined) throw new Error('no pid');
  return child.pid;
}

// Both readings run on any POSIX machine, so Linux CI covers the one macOS relies on.
describe.each([
  ['procfs', true],
  ['ps', false],
])('reading a process through %s', (_name, useProcfs) => {
  it.skipIf(useProcfs && process.platform !== 'linux')('reads its arguments', () => {
    const read = launchArguments(sleeper(), useProcfs);
    const joined = Array.isArray(read) ? read.join(' ') : (read as { command: string }).command;
    expect(joined).toBe('/bin/sh -c sleep 30; : disnodo-probe');
  });

  it.skipIf(useProcfs && process.platform !== 'linux')('reads its parent and group', () => {
    const pid = sleeper();
    const stat = processStat(pid, useProcfs);
    expect(stat?.ppid).toBe(process.pid);
    expect(stat?.pgrp).toBe(pid);
  });

  it('says a process that is gone has exited, and reads no fields from it', async () => {
    const pid = sleeper();
    const child = children.at(-1);
    child?.kill('SIGKILL');
    await new Promise((resolve) => child?.once('exit', resolve));
    expect(launchArguments(pid, useProcfs)).toBe('exited');
    expect(processStat(pid, useProcfs)).toBeUndefined();
  });
});

describe('liveGroupMembers', () => {
  it('counts a group while it runs and none once it is gone', async () => {
    const pid = sleeper();
    expect(liveGroupMembers(pid)).toBeGreaterThanOrEqual(1);
    const child = children.at(-1);
    process.kill(-pid, 'SIGKILL');
    await new Promise((resolve) => child?.once('exit', resolve));
    // The orphaned sleep is reaped by init a moment later.
    for (let i = 0; i < 40 && liveGroupMembers(pid) !== 0; i++) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(liveGroupMembers(pid)).toBe(0);
  });
});
