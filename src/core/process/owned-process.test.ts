import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, describe, expect, it } from 'vitest';
import { isAlive } from '../environment/fixture';
import { OwnedProcess, supervisorScript } from './owned-process';

const started: OwnedProcess[] = [];
const cleanups: (() => Promise<void>)[] = [];
const env = { PATH: process.env['PATH'] ?? '/usr/bin:/bin' };

async function start(command: string): Promise<OwnedProcess> {
  const owned = await OwnedProcess.start({ command, cwd: tmpdir(), env });
  started.push(owned);
  return owned;
}

afterEach(async () => {
  await Promise.all(started.splice(0).map((owned) => owned.stop({ graceMs: 200 })));
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

async function until(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 5_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await predicate())) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for condition');
    await delay(25);
  }
}

describe('OwnedProcess', () => {
  it('rejects a command that cannot be spawned instead of crashing the runtime', async () => {
    await expect(
      OwnedProcess.start({ command: 'true', cwd: '/nonexistent/disnodo', env }),
    ).rejects.toThrow(/ENOENT/);
  });

  it('reports output and the exit status of the command', async () => {
    const owned = await start('echo ready-$((40+2)); exit 7');
    expect(await owned.exited).toEqual({ code: 7, signal: null });
    expect(owned.output).toContain('ready-42');
    await until(() => !owned.isGroupAlive());
  });

  it('stops every process it started, not just the first', async () => {
    const owned = await start('sleep 30 & sleep 30 & echo started; wait');
    await until(() => owned.output.includes('started'));
    expect(owned.isGroupAlive()).toBe(true);
    expect(await owned.stop()).toEqual({ escalated: false });
    expect(owned.isGroupAlive()).toBe(false);
  });

  it('escalates to SIGKILL when processes ignore SIGTERM', async () => {
    const owned = await start("trap '' TERM; echo stubborn; while :; do sleep 0.1; done");
    await until(() => owned.output.includes('stubborn'));
    expect(await owned.stop({ graceMs: 300 })).toEqual({ escalated: true });
    expect(owned.isGroupAlive()).toBe(false);
  });

  it('cleans up stragglers the command left behind', async () => {
    const owned = await start('sleep 30 & echo left-behind');
    await owned.exited;
    // The command exited, but the background sleep is still in the group.
    expect(owned.isGroupAlive()).toBe(true);
    await owned.stop();
    expect(owned.isGroupAlive()).toBe(false);
  });

  /**
   * Starts `command` under the supervisor in an intermediate owner that holds the lifeline, then
   * SIGKILLs that owner, after it sent the group SIGTERM when `stopFirst`. Resolves with the
   * group and the PIDs the command wrote to its PID file, once the owner is dead.
   */
  async function orphan(command: (pidFile: string) => string, { stopFirst = false } = {}) {
    const pidFile = join(await mkdtemp(join(tmpdir(), 'disnodo-owner-')), 'pids');
    const ownerSource = `
      const { spawn } = require('node:child_process');
      const child = spawn('/bin/sh', ['-c', process.env.SCRIPT, 'supervisor', process.env.COMMAND], {
        detached: true, stdio: ['ignore', 'ignore', 'ignore', 'pipe'],
      });
      console.log(child.pid);
      process.stdin.once('data', () => {
        if (process.env.STOP_FIRST) process.kill(-child.pid, 'SIGTERM');
        process.kill(process.pid, 'SIGKILL');
      });
      setInterval(() => {}, 1000);
    `;
    const owner = spawn(process.execPath, ['-e', ownerSource], {
      env: {
        ...env,
        SCRIPT: supervisorScript,
        COMMAND: command(pidFile),
        ...(stopFirst ? { STOP_FIRST: '1' } : {}),
      },
      stdio: ['pipe', 'pipe', 'inherit'],
    });
    const group = await new Promise<number>((resolve) => {
      owner.stdout.once('data', (chunk: Buffer) => {
        resolve(Number(chunk.toString().trim()));
      });
    });
    const commandPids = async () =>
      (await readFile(pidFile, 'utf8').catch(() => '')).split('\n').filter(Boolean).map(Number);
    await until(async () => (await commandPids()).length > 0);
    const pids = await commandPids();
    owner.stdin.write('die\n');
    await new Promise((resolve) => owner.once('exit', resolve));
    cleanups.push(async () => {
      for (const pid of pids) if (isAlive(pid)) process.kill(pid, 'SIGKILL');
      await rm(dirname(pidFile), { recursive: true });
    });
    return { group, pids };
  }

  it('terminates the group when the owning process dies without cleaning up', async () => {
    const { group, pids } = await orphan(
      (pidFile) => `sleep 30 & echo $! > ${pidFile}; sleep 30 & echo $! >> ${pidFile}; wait`,
    );
    // The command's processes end on SIGTERM as soon as the lifeline breaks;
    // the watcher lingers for its grace period, then takes the group down with it.
    await until(() => pids.every((pid) => !isAlive(pid)), 2_000);
    await until(() => !isAlive(-group), 10_000);
  });

  it('ends what an exited command left behind when the owner dies later', async () => {
    const { pids } = await orphan((pidFile) => `sleep 30 & echo $! > ${pidFile}`);
    await until(() => pids.every((pid) => !isAlive(pid)), 2_000);
  });

  it('ends a process that ignores SIGTERM when the owner dies while stopping it', async () => {
    const { pids } = await orphan(
      (pidFile) => `trap '' TERM; echo $$ > ${pidFile}; while :; do sleep 0.1; done`,
      { stopFirst: true },
    );
    await until(() => pids.every((pid) => !isAlive(pid)), 8_000);
  });

  it('leaves nothing running once a command is done, and stops without escalating', async () => {
    const owned = await start('sleep 30 & echo left');
    await owned.exited;
    expect(owned.isGroupAlive()).toBe(true);
    expect(await owned.stop()).toEqual({ escalated: false });
    const quick = await start('echo done');
    await quick.exited;
    await until(() => !quick.isGroupAlive(), 1_000);
  });
});
