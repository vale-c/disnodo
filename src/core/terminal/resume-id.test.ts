import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import type { WorkspaceId } from '@shared/workspace';
import { TerminalHost } from './terminal-host';

// Codex may record its session just after Disnodo first looks, then wait in silence.
it('finds an agent’s session id even when the agent goes quiet after the first look', async () => {
  const host = new TerminalHost({ baseEnv: process.env, platform: 'linux' });
  let looks = 0;
  try {
    const { id } = host.create({
      workspaceId: 'test-workspace' as WorkspaceId,
      cwd: tmpdir(),
      size: { cols: 80, rows: 24 },
      agent: 'codex',
      command: {
        file: '/bin/sh',
        args: [
          '-c',
          String.raw`printf '\033]0;one\007'; sleep 0.3; printf '\033]0;two\007'; sleep 30`,
        ],
      },
      findResumeId: () => (++looks === 1 ? undefined : 'recorded'),
    });
    await expect.poll(() => host.get(id)?.info.resumeId, { timeout: 4_000 }).toBe('recorded');
  } finally {
    await host.shutdown({ graceMs: 200 });
  }
});
