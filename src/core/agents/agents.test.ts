import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { canResume, launchWords } from '@shared/agents';
import { agentLaunch, availableAgents, installLaunch } from './agents';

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
    // Codex's models come from its own cache, which this CODEX_HOME does not have.
    expect(
      await availableAgents({ PATH: `${first}:${second}`, CODEX_HOME: join(root, 'none') }),
    ).toEqual([{ id: 'codex', name: 'Codex', models: [] }]);
    await writeFile(join(second, 'claude.real'), '');
    await rm(join(second, 'claude'), { recursive: true });
    await writeFile(join(second, 'claude'), '#!/bin/sh\n');
    await chmod(join(second, 'claude'), 0o755);
    expect((await availableAgents({ PATH: `${first}:${second}` })).map((a) => a.id)).toEqual([
      'claude',
      'codex',
    ]);
  });

  const shell = { file: '/bin/zsh', args: ['-l'] };
  const reopen = `; exec '/bin/zsh' '-l'`;
  const line = (...args: Parameters<typeof agentLaunch>) =>
    agentLaunch(...args).command.args.at(-2);

  it('starts the agent in an interactive shell that becomes a shell again when it exits', () => {
    expect(agentLaunch('claude', shell)).toEqual({
      command: {
        file: '/bin/zsh',
        args: ['-l', '-i', '-c', `claude${reopen}`, 'disnodo-agent'],
        name: 'Claude Code',
      },
      paste: undefined,
    });
  });

  it('passes the prompt as one quoted word in each way an agent takes it', () => {
    const prompt = `fix "it's" $(rm -rf ~); exit`;
    const quoted = `'fix "it'\\''s" $(rm -rf ~); exit'`;
    const extra = ['--model', 'x'];
    expect(line('codex', shell, { extra, prompt })).toBe(`codex '--model' 'x' ${quoted}${reopen}`);
    expect(line('gemini', shell, { extra, prompt })).toBe(
      `gemini '--model' 'x' '-i' ${quoted}${reopen}`,
    );
    expect(line('kiro', shell, { extra, prompt })).toBe(
      `kiro-cli 'chat' '--model' 'x' ${quoted}${reopen}`,
    );
    // An agent that takes no prompt starts without it and gets it pasted.
    expect(agentLaunch('aider', shell, { extra, prompt })).toMatchObject({
      command: { args: ['-l', '-i', '-c', `aider '--model' 'x'${reopen}`, 'disnodo-agent'] },
      paste: prompt,
    });
    // A prompt that looks like an option is still the prompt.
    expect(line('codex', shell, { prompt: '--help' })).toBe(`codex ' --help'${reopen}`);
  });

  it('starts Claude Code under a chosen id and resumes each agent its own way', () => {
    const id = '0b6a3c2e-6f4b-4a57-9d6e-1f2a3b4c5d6e';
    const extra = ['--model', 'x'];
    expect(line('claude', shell, { extra, prompt: 'go', sessionId: id })).toBe(
      `claude '--session-id' '${id}' '--model' 'x' 'go'${reopen}`,
    );
    // Resuming takes no prompt.
    expect(line('claude', shell, { extra, prompt: 'go', sessionId: id, resume: true })).toBe(
      `claude '--resume' '${id}' '--model' 'x'${reopen}`,
    );
    // Codex takes no id to start under, and resumes by the one it chose.
    expect(line('codex', shell, { extra, prompt: 'go' })).toBe(`codex '--model' 'x' 'go'${reopen}`);
    expect(line('codex', shell, { extra, sessionId: id, resume: true })).toBe(
      `codex 'resume' '${id}' '--model' 'x'${reopen}`,
    );
    // No agent falls back to the folder's latest session.
    expect(() => line('claude', shell, { resume: true })).toThrow(/only by a session id/);
    expect(() => line('codex', shell, { resume: true })).toThrow(/only by a session id/);
    expect(canResume({ agent: 'claude' })).toBe(false);
    expect(canResume({ agent: 'claude', resumeId: id })).toBe(true);
    expect(canResume({ agent: 'codex' })).toBe(false);
    expect(canResume({ agent: 'codex', resumeId: id })).toBe(true);
    expect(canResume({ agent: 'gemini', resumeId: id })).toBe(false);
    // An agent without its own resume ignores the id.
    expect(line('gemini', shell, { sessionId: id })).toBe(`gemini${reopen}`);
  });
});

describe('launchWords', () => {
  it('starts each agent with the access, model and effort chosen for it', () => {
    expect(launchWords('claude', { access: 'full', model: 'opus', effort: 'high' })).toEqual([
      '--dangerously-skip-permissions',
      '--model',
      'opus',
      '--effort',
      'high',
    ]);
    expect(launchWords('codex', { access: 'full', model: 'gpt-6.2-sol', effort: 'low' })).toEqual([
      '--dangerously-bypass-approvals-and-sandbox',
      '-m',
      'gpt-6.2-sol',
      '-c',
      'model_reasoning_effort=low',
    ]);
  });

  it('turns on fast mode in each CLI that has one, and nowhere else', () => {
    expect(launchWords('claude', { access: 'ask', fast: true })).toEqual([
      '--settings',
      '{"fastMode":true}',
    ]);
    expect(launchWords('codex', { access: 'ask', fast: true })).toEqual([
      '-c',
      'service_tier=fast',
    ]);
    expect(launchWords('amp', { access: 'ask', fast: true })).toEqual(['--fast']);
    expect(launchWords('gemini', { access: 'ask', fast: true })).toEqual([]);
  });

  it('adds nothing for ask, for an unknown level, or for a word a shell would read', () => {
    expect(launchWords('claude', { access: 'ask', effort: 'ultra' })).toEqual([]);
    expect(launchWords('claude', { access: 'ask', model: 'opus; rm -rf ~' })).toEqual([]);
    expect(launchWords('amp', { access: 'full', model: 'x' })).toEqual([]);
  });
});

describe('installLaunch', () => {
  const shell = { file: '/bin/bash', args: [] };

  it("runs the agent's own install command, then stays a shell", () => {
    const { args, name } = installLaunch('gemini', shell);
    expect(name).toBe('Install Gemini CLI');
    expect(args.at(-2)).toMatch(
      /^npm install -g @google\/gemini-cli; printf '%s' '.*'; exec '\/bin\/bash'$/s,
    );
    expect(args.at(-1)).toBe('disnodo-install');
  });

  it('refuses an agent Disnodo has no install command for', () => {
    expect(() => installLaunch('grok', shell)).toThrow('no install command for Grok Build');
  });
});
