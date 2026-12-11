import { tmpdir } from 'node:os';
import { Terminal as HeadlessTerminal } from '@xterm/headless';
import { describe, expect, it, vi } from 'vitest';
import type { ProgramRecord } from '@shared/terminal';
import type { WorkspaceId } from '@shared/workspace';
import { TerminalHost } from './terminal-host';
import { ProgramStatus } from './program-status';

const report = (body: string) => `\x1b]7501;${body}\x1b\\`;

describe('ProgramStatus', () => {
  it('keeps a result parsed after the terminal process exited, and no report of work', async () => {
    const terminal = new HeadlessTerminal({ allowProposedApi: true });
    const published: (readonly ProgramRecord[])[] = [];
    const status = new ProgramStatus(terminal, {
      changed: (records) => published.push(records),
      foregroundJob: () => undefined,
      source: () => 'unverified',
      agentEnded: () => undefined,
      reply: () => undefined,
    });
    try {
      status.terminalExited();
      // xterm parses a write later, so output can still arrive here after the exit.
      await new Promise<void>((parsed) => {
        terminal.write(
          report('state=working:id=late') +
            report('state=blocked:id=asks') +
            report('state=done:id=turn'),
          parsed,
        );
      });
      expect(published.flat().map(({ id, state }) => [id, state])).toEqual([['turn', 'done']]);
    } finally {
      status.dispose();
      terminal.dispose();
    }
  });
});

describe('terminal queries', () => {
  it('are left to the attached window', async () => {
    const host = new TerminalHost({ baseEnv: process.env, platform: 'linux' });
    try {
      const { id } = host.create({
        workspaceId: 'test-workspace' as WorkspaceId,
        cwd: tmpdir(),
        size: { cols: 80, rows: 24 },
        command: {
          file: '/bin/bash',
          args: [
            '--norc',
            '--noprofile',
            '-c',
            `sleep 0.3; printf '\\033[c'; IFS= read -t 3 -rs -d c reply; echo "reply=\${reply:+yes}\${reply:-none}"`,
          ],
        },
      });
      let output = '';
      host.get(id)?.attach({
        reset: () => undefined,
        data: (chunk) => {
          output += chunk;
        },
        exit: () => undefined,
      });
      await vi.waitFor(() => {
        expect(output).toContain('reply=none');
      }, 5_000);
    } finally {
      await host.shutdown({ graceMs: 200 });
    }
  });
});
