import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, describe, expect, it } from 'vitest';
import { OwnedProcess, supervisorScript } from './owned-process';

const started: OwnedProcess[] = [];
const env = { PATH: process.env['PATH'] ?? '/usr/bin:/bin' };

async function start(command: string): Promise<OwnedProcess> {
  const owned = await OwnedProcess.start({ command, cwd: tmpdir(), env });
  started.push(owned);
  return owned;
}

afterEach(async () => {
  await Promise.all(started.splice(0).map((owned) => owned.stop({ graceMs: 200 })));
});

async function until(predicate: () => boolean, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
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

  it('terminates the group when the owning process dies without cleaning up', async () => {
    // An intermediate owner holds the lifeline, prints the group, then gets SIGKILLed.
    const ownerSource = `
      const { spawn } = require('node:child_process');
      const child = spawn('/bin/sh', ['-c', process.env.SCRIPT, 'supervisor', 'sleep 30 & sleep 30 & wait'], {
        detached: true, stdio: ['ignore', 'ignore', 'ignore', 'pipe'],
      });
      console.log(child.pid);
      setInterval(() => {}, 1000);
    `;
    const owner = spawn(process.execPath, ['-e', ownerSource], {
      env: { ...env, SCRIPT: supervisorScript },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    const group = await new Promise<number>((resolve) => {
      owner.stdout.once('data', (chunk: Buffer) => {
        resolve(Number(chunk.toString().trim()));
      });
    });
    const groupAlive = () => {
      try {
        process.kill(-group, 0);
        return true;
      } catch {
        return false;
      }
    };
    await until(groupAlive);
    owner.kill('SIGKILL');
    await until(() => !groupAlive());
  });
});
