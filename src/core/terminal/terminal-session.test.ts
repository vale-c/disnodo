import type * as Fs from 'node:fs';
import { tmpdir } from 'node:os';
import { Terminal as HeadlessTerminal } from '@xterm/headless';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProgramRecord } from '@shared/terminal';
import type { WorkspaceId } from '@shared/workspace';
import { TerminalHost } from './terminal-host';
import { ProgramStatus } from './terminal-session';

const procfs = vi.hoisted(() => ({ failing: false }));

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof Fs>();
  const readFileSync = ((path: unknown, ...rest: unknown[]) => {
    if (procfs.failing && typeof path === 'string' && path.endsWith('/cmdline')) {
      throw Object.assign(new Error('EMFILE: too many open files'), { code: 'EMFILE' });
    }
    return Reflect.apply(actual.readFileSync, actual, [path, ...rest]) as unknown;
  }) as typeof actual.readFileSync;
  return { ...actual, readFileSync };
});

const report = (body: string) => `\x1b]7501;${body}\x1b\\`;

afterEach(() => {
  procfs.failing = false;
});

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
  const query = `printf '\\033[c'; IFS= read -t 3 -rs -d c reply; echo "reply=\${reply:+yes}\${reply:-none}"`;

  it('are answered by the session while no window is attached', async () => {
    const host = new TerminalHost({ baseEnv: process.env, platform: 'linux' });
    try {
      const { id } = await host.create({
        workspaceId: 'test-workspace' as WorkspaceId,
        cwd: tmpdir(),
        size: { cols: 80, rows: 24 },
        command: { file: '/bin/bash', args: ['--norc', '--noprofile', '-c', query] },
      });
      await vi.waitFor(async () => {
        expect(await host.get(id)?.screenText(5)).toContain('reply=yes');
      }, 2_000);
    } finally {
      await host.shutdown({ graceMs: 200 });
    }
  });

  it('are left to the attached window', async () => {
    const host = new TerminalHost({ baseEnv: process.env, platform: 'linux' });
    try {
      const { id } = await host.create({
        workspaceId: 'test-workspace' as WorkspaceId,
        cwd: tmpdir(),
        size: { cols: 80, rows: 24 },
        command: {
          file: '/bin/bash',
          args: ['--norc', '--noprofile', '-c', `sleep 0.3; ${query}`],
        },
      });
      // A window that never answers: the session must not answer for it.
      host
        .get(id)
        ?.attach({ reset: () => undefined, data: () => undefined, exit: () => undefined });
      await vi.waitFor(async () => {
        expect(await host.get(id)?.screenText(5)).toContain('reply=none');
      }, 5_000);
    } finally {
      await host.shutdown({ graceMs: 200 });
    }
  });
});

describe('an agent session whose launch cannot be read for a while', () => {
  const agentSession = (host: TerminalHost, script: string) =>
    host.create({
      workspaceId: 'test-workspace' as WorkspaceId,
      cwd: tmpdir(),
      size: { cols: 80, rows: 24 },
      command: { file: '/bin/sh', args: ['-i', '-c', `${script}; exec /bin/sh`, 'disnodo-agent'] },
      agent: 'claude',
    });

  it('does not take the agent for ended when a prompt mark drops its records', async () => {
    const host = new TerminalHost({ baseEnv: { ...process.env, PS1: '$ ' }, platform: 'linux' });
    try {
      await agentSession(
        host,
        // The reports as `printf` writes them: ESC, BEL and the closing backslash in octal.
        `sh -c 'printf "\\033]7501;state=working\\033\\134"; sleep 0.6; printf "\\033]133;A\\007"; sleep 1.5'`,
      );
      await vi.waitFor(() => {
        expect(host.list()[0]?.programs).toMatchObject([{ state: 'working', source: 'agent' }]);
      });
      procfs.failing = true;
      await vi.waitFor(() => {
        expect(host.list()[0]?.programs).toEqual([]);
      }, 3_000);
      procfs.failing = false;
      expect(host.list()[0]?.endedDuring).toBeUndefined();
    } finally {
      await host.shutdown({ graceMs: 200 });
    }
  });

  it('still credits the agent once the read works again', async () => {
    const host = new TerminalHost({ baseEnv: { ...process.env, PS1: '$ ' }, platform: 'linux' });
    try {
      procfs.failing = true;
      await agentSession(
        host,
        `sh -c 'sleep 1.6; printf "\\033]7501;state=done\\033\\134"; sleep 0.5'`,
      );
      // Past the launch check, which runs once a second and fails this time.
      await new Promise((resolve) => setTimeout(resolve, 1_300));
      procfs.failing = false;
      await vi.waitFor(() => {
        expect(host.list()[0]?.programs).toMatchObject([{ state: 'done', source: 'agent' }]);
      }, 3_000);
    } finally {
      await host.shutdown({ graceMs: 200 });
    }
  });
});
