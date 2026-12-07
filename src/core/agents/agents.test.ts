import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { agentLaunch, availableAgents } from './agents';

let root: string;
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('agents', () => {
  it('lists the agents found as executables on PATH', async () => {
    root = await mkdtemp(join(tmpdir(), 'disnodo-agents-'));
    const [first, second] = [join(root, 'a'), join(root, 'b')];
    await Promise.all([mkdir(first), mkdir(second)]);
    await writeFile(join(first, 'codex'), '#!/bin/sh\n');
    await chmod(join(first, 'codex'), 0o755);
    // Not executable, and a directory: neither counts.
    await writeFile(join(first, 'claude'), '');
    await mkdir(join(second, 'claude'));
    expect(await availableAgents({ PATH: `${first}:${second}` })).toEqual([
      { id: 'codex', name: 'Codex' },
    ]);
    await writeFile(join(second, 'claude.real'), '');
    await rm(join(second, 'claude'), { recursive: true });
    await writeFile(join(second, 'claude'), '#!/bin/sh\n');
    await chmod(join(second, 'claude'), 0o755);
    expect((await availableAgents({ PATH: `${first}:${second}` })).map((a) => a.id)).toEqual([
      'claude',
      'codex',
    ]);
  });

  it('adds the user arguments to the agent command as quoted words', () => {
    expect(
      agentLaunch('claude', { file: '/bin/zsh', args: ['-l'] }, ['--model', "it's"]).args.at(-1),
    ).toBe(`claude '--model' 'it'\\''s'; exec '/bin/zsh' '-l'`);
  });

  it('starts the agent in an interactive shell that becomes a shell again when it exits', () => {
    expect(agentLaunch('claude', { file: '/bin/zsh', args: ['-l'] })).toEqual({
      file: '/bin/zsh',
      args: ['-l', '-i', '-c', "claude; exec '/bin/zsh' '-l'"],
      name: 'Claude Code',
    });
  });
});
