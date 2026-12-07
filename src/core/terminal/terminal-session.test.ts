import { Terminal as HeadlessTerminal } from '@xterm/headless';
import { describe, expect, it } from 'vitest';
import type { ProgramRecord } from '@shared/terminal';
import { ProgramStatus } from './terminal-session';

const report = (body: string) => `\x1b]7501;${body}\x1b\\`;

describe('ProgramStatus', () => {
  it('keeps a result parsed after the terminal process exited, and no report of work', async () => {
    const terminal = new HeadlessTerminal({ allowProposedApi: true });
    const published: (readonly ProgramRecord[])[] = [];
    const status = new ProgramStatus(terminal, {
      changed: (records) => published.push(records),
      foregroundJob: () => undefined,
      source: () => 'unverified',
      checkQuiet: () => undefined,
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
