import { tmpdir } from 'node:os';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { WorkspaceId } from '@shared/workspace';
import { TerminalHost, type CreateTerminalOptions } from './terminal-host';

let host: TerminalHost;
const options = (line: string): CreateTerminalOptions => ({
  workspaceId: 'w1' as WorkspaceId,
  cwd: tmpdir(),
  size: { cols: 80, rows: 24 },
  command: { file: '/bin/sh', args: ['-c', line] },
  agent: 'claude',
});

beforeEach(() => {
  host = new TerminalHost({ baseEnv: process.env, platform: process.platform });
});
afterEach(() => host.shutdown({ graceMs: 200 }));

it('starts nothing for an account that was removed while the launch waited', () => {
  const gone = () => {
    throw new Error('removed');
  };
  expect(() => host.create({ ...options('sleep 5'), confirm: gone })).toThrow('removed');
  expect(host.list()).toEqual([]);
});

it('counts a closed session as living until its process has ended', async () => {
  const { id } = host.create(options('trap "" HUP TERM; echo ready; while :; do sleep 0.1; done'));
  await expect.poll(() => host.living().map((session) => session.id)).toEqual([id]);
  const ended = host.close(id);
  expect(host.list()).toEqual([]);
  expect(host.living().map((session) => session.id)).toEqual([id]);
  await ended;
  expect(host.living()).toEqual([]);
});
