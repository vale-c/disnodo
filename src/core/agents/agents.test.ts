import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { launchWords } from '@shared/agents';
import { agentLaunch, availableAgents } from './agents';

let root: string;
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

it('lists only supported agents with executable files on PATH', async () => {
  root = await mkdtemp(join(tmpdir(), 'disnodo-agents-'));
  await writeFile(join(root, 'codex'), '#!/bin/sh\n');
  await chmod(join(root, 'codex'), 0o755);
  await writeFile(join(root, 'claude'), '');
  await mkdir(join(root, 'grok'));
  await writeFile(join(root, 'aider'), '#!/bin/sh\n', { mode: 0o755 });
  // Codex's models come from its own cache, which this CODEX_HOME does not have.
  expect(await availableAgents({ PATH: root, CODEX_HOME: join(root, 'none') })).toEqual([
    { id: 'codex', name: 'Codex', models: [] },
  ]);
});

describe('agentLaunch', () => {
  const shell = { file: '/bin/zsh', args: ['-l'] };
  const line = (...args: Parameters<typeof agentLaunch>) => agentLaunch(...args).args.at(-2);

  it('passes the prompt and options as quoted words, then becomes the shell again', () => {
    const prompt = `fix "it's" $(rm -rf ~); exit`;
    expect(line('claude', shell, { extra: ['--model', 'x'], prompt })).toBe(
      `claude '--model' 'x' 'fix "it'\\''s" $(rm -rf ~); exit'; exec '/bin/zsh' '-l'`,
    );
    // A leading dash would read as an option.
    expect(line('claude', shell, { prompt: '--help' })).toBe(
      `claude ' --help'; exec '/bin/zsh' '-l'`,
    );
  });

  it('starts an agent under a known id and resumes exactly that id, ending if the resume fails', () => {
    const id = '0b6a3c2e-6f4b-4a57-9d6e-1f2a3b4c5d6e';
    expect(line('claude', shell, { prompt: 'go', sessionId: id })).toBe(
      `claude '--session-id' '${id}' 'go'; exec '/bin/zsh' '-l'`,
    );
    expect(line('codex', shell, { sessionId: id, resume: true, prompt: 'ignored' })).toBe(
      `codex '--no-daemon' 'resume' '${id}'; exit`,
    );
    expect(() => line('claude', shell, { resume: true })).toThrow(/only by a session id/);
  });
});

it('drops a chosen model or effort a shell could misread, or the agent does not know', () => {
  expect(launchWords('claude', { access: 'ask', model: 'opus; rm -rf ~' })).toEqual([]);
  expect(launchWords('claude', { access: 'ask', effort: 'ultra' })).toEqual([]);
});
