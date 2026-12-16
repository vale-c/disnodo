import { execFileSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaultAccount, type AccountId } from '@shared/accounts';
import type { AgentId } from '@shared/agents';
import { openDatabase } from '../storage/database';
import { Preferences } from '../storage/preferences';
import { parseAntigravityStatus, parseClaudeStatus, parseGrokStatus } from './account-status';
import { AccountStore } from './accounts';
import { agentLaunch } from './agents';
import { signInOutput } from './sign-in';

let root: string;
let store: AccountStore;
let env: NodeJS.ProcessEnv;
const homes = () => join(root, 'accounts');
const reopen = () => {
  const db = openDatabase(join(root, 'state.db'));
  return new AccountStore(db, new Preferences(db), homes());
};

const added = (agent: AgentId) => {
  const id = store.add(agent);
  store.keep(agent, id);
  return id;
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'disnodo-accounts-'));
  mkdirSync(join(root, 'home', '.claude', 'skills'), { recursive: true });
  writeFileSync(join(root, 'home', '.claude', 'settings.json'), '{}');
  writeFileSync(join(root, 'home', '.claude', '.credentials.json'), 'the-default-secret');
  env = { HOME: join(root, 'home'), PATH: '/usr/bin:/bin', ANTHROPIC_API_KEY: 'default-key' };
  store = reopen();
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('a single account', () => {
  it('starts exactly as it did before accounts', async () => {
    expect(store.list('claude')).toEqual([{ id: 'default', label: 'Account 1', named: false }]);
    const launch = await store.launch('claude', store.active('claude'), env);
    expect(launch.env).toBe(env);
    expect(launch.prefix).toEqual([]);
    expect(existsSync(homes())).toBe(false);
  });
});

describe('an added account', () => {
  it('gets a private home that shares setup and conversations, never a credential', async () => {
    const { env: own } = await store.launch('claude', added('claude'), env);
    const home = own['CLAUDE_CONFIG_DIR'] ?? '';
    expect(home.startsWith(homes())).toBe(true);
    expect(statSync(home).mode & 0o777).toBe(0o700);
    expect(lstatSync(join(home, 'settings.json')).isSymbolicLink()).toBe(true);
    expect(lstatSync(join(home, 'projects')).isSymbolicLink()).toBe(true);
    expect(existsSync(join(home, '.credentials.json'))).toBe(false);
  });

  it('never replaces what the CLI wrote into its home', async () => {
    const id = added('claude');
    const home = (await store.launch('claude', id, env)).env['CLAUDE_CONFIG_DIR'] ?? '';
    rmSync(join(home, 'settings.json'));
    writeFileSync(join(home, 'settings.json'), 'own');
    writeFileSync(join(home, '.claude.json'), 'own');
    await store.launch('claude', id, env);
    expect(readFileSync(join(home, 'settings.json'), 'utf8')).toBe('own');
    expect(readFileSync(join(home, '.claude.json'), 'utf8')).toBe('own');
  });

  it("wins over the shell's own variables, aliases and keys", async () => {
    const id = added('claude');
    const { prefix, env: own } = await store.launch('claude', id, env);
    const bin = join(root, 'bin');
    mkdirSync(bin);
    writeFileSync(
      join(bin, 'claude'),
      '#!/bin/sh\necho "$CLAUDE_CONFIG_DIR|${ANTHROPIC_API_KEY-unset}|$1"\n',
      { mode: 0o755 },
    );
    const rc = join(root, 'rc');
    writeFileSync(
      rc,
      `export PATH=${bin}:$PATH CLAUDE_CONFIG_DIR=/elsewhere ANTHROPIC_API_KEY=from-rc
alias claude='CLAUDE_CONFIG_DIR=/alias claude'\n`,
    );
    const { file, args } = agentLaunch(
      'claude',
      { file: '/bin/bash', args: ['--rcfile', rc] },
      { prefix, prompt: 'hi', sessionId: 'x', resume: true },
    );
    const printed = execFileSync(file, args, {
      env: { PATH: '/usr/bin:/bin' },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    expect(printed.trim()).toBe(`${own['CLAUDE_CONFIG_DIR'] ?? ''}|unset|--resume`);
  });

  it('takes its links with it when removed, not what they point to', async () => {
    const id = added('claude');
    const home = (await store.launch('claude', id, env)).env['CLAUDE_CONFIG_DIR'] ?? '';
    store.use('claude', id);
    writeFileSync(join(home, 'projects', 'talk.jsonl'), 'kept');
    let signedOutOf: boolean | undefined;
    await store.remove('claude', id, () => {
      signedOutOf = existsSync(home);
      return Promise.reject(new Error('offline'));
    });
    expect(signedOutOf).toBe(true);
    expect(existsSync(home)).toBe(false);
    const kept = join(root, 'home', '.claude');
    expect(readFileSync(join(kept, 'projects', 'talk.jsonl'), 'utf8')).toBe('kept');
    expect(readFileSync(join(kept, '.credentials.json'), 'utf8')).toBe('the-default-secret');
    expect(store.active('claude')).toBe(defaultAccount);
    await expect(store.launch('claude', id, env)).rejects.toThrow('was removed');
  });

  it('cannot be started while it is being removed', async () => {
    const id = added('claude');
    await store.remove('claude', id, async () => {
      await expect(store.launch('claude', id, env)).rejects.toThrow('was removed');
    });
  });
});

it('keeps accounts, names and the active one across a restart', () => {
  const work = added('codex');
  const other = added('codex');
  store.identify('codex', work, 'work@example.test');
  store.rename('codex', other, ' Side ');
  store.use('codex', other);
  const again = reopen();
  expect(again.list('codex').map(({ label }) => label)).toEqual([
    'Account 1',
    'work@example.test',
    'Side',
  ]);
  expect(again.active('codex')).toBe(other);
  expect(() => {
    again.rename('codex', other, 'work@example.test');
  }).toThrow('is called');
  again.rename('codex', other, '');
  expect(again.list('codex')[2]?.label).toBe('Account 3');
});

it('offers and starts an account only once it has signed in, and finds it after a crash', async () => {
  const id = store.add('claude');
  expect(store.list('claude')).toHaveLength(1);
  expect(() => {
    store.use('claude', id);
  }).toThrow('was removed');
  await expect(store.launch('claude', id, env)).rejects.toThrow('was removed');
  expect((await store.prepare('claude', id, env)).account).toBe(id);
  expect(reopen().pending()).toEqual([{ agent: 'claude', id }]);
  store.keep('claude', id);
  expect(store.pending()).toEqual([]);
  expect((await store.launch('claude', id, env)).account).toBe(id);
});

it.each([
  ['claude', '.claude/settings.json', '{"apiKeyHelper":"./key.sh"}', 'apiKeyHelper'],
  ['claude', '.claude/settings.json', '{"env":{"ANTHROPIC_AUTH_TOKEN":"a-secret"}}', 'AUTH_TOKEN'],
  ['codex', '.codex/config.toml', 'model = "m"\nmodel_provider = "azure"\n', 'model_provider'],
  ['grok', '.grok/config.toml', '[auth]\nauth_provider_command = "x"\n', 'auth_provider_command'],
] as const)(
  'never starts an added %s account with a credential from shared settings (%s %s)',
  async (agent, file, text, setting) => {
    const id = added(agent);
    mkdirSync(join(root, 'home', file, '..'), { recursive: true });
    writeFileSync(join(root, 'home', file), text);
    const refusal = await store.launch(agent, id, env).then(String, String);
    expect(refusal).toContain(setting);
    expect(refusal).not.toContain('a-secret');
    expect((await store.launch(agent, defaultAccount, env)).env).toBe(env);
  },
);

it('starts with a custom provider that is only defined', async () => {
  mkdirSync(join(root, 'home', '.codex'));
  writeFileSync(
    join(root, 'home', '.codex', 'config.toml'),
    'model_provider = "openai"\n[profiles.azure]\nmodel_provider = "azure"\n',
  );
  const id = added('codex');
  expect((await store.launch('codex', id, env)).account).toBe(id);
});

it('removes an account whose shared folders cannot be prepared', async () => {
  const id = added('codex');
  await store.launch('codex', id, env);
  rmSync(join(root, 'home', '.codex'), { recursive: true });
  writeFileSync(join(root, 'home', '.codex'), 'not a folder');
  await expect(store.launch('codex', id, env)).rejects.toThrow();
  expect(store.environment('codex', id, env)['CODEX_HOME']).toBe(join(homes(), 'codex', id));
  await store.remove('codex', id, () => Promise.resolve());
  expect(existsSync(join(homes(), 'codex', id))).toBe(false);
});

it('stops naming a person once the account uses a key', () => {
  const id = added('claude');
  store.identify('claude', id, 'me@example.test');
  store.identify('claude', id, undefined);
  expect(store.list('claude')[1]?.label).toBe('Account 2');
});

it('refuses a second Antigravity account, and an account of another agent', () => {
  expect(() => store.add('antigravity')).toThrow('one sign-in');
  const codex = added('codex');
  expect(() => {
    store.use('claude', codex);
  }).toThrow('was removed');
  expect(() => {
    store.use('claude', '../../etc' as AccountId);
  }).toThrow('was removed');
});

describe('what each CLI says about its sign-in', () => {
  it('reads Claude Code', () => {
    const claude = (value: object) => parseClaudeStatus(JSON.stringify(value));
    expect(
      claude({
        loggedIn: true,
        authMethod: 'claude.ai',
        email: 'me@example.test',
        orgName: "me@example.test's Organization",
        subscriptionType: 'max',
      }),
    ).toEqual({ kind: 'signed-in', who: 'me@example.test', detail: 'Max' });
    expect(
      claude({ loggedIn: true, apiKeySource: 'ANTHROPIC_API_KEY', email: 'me@example.test' }),
    ).toEqual({ kind: 'signed-in', detail: 'API key from ANTHROPIC_API_KEY' });
    expect(claude({ loggedIn: false, authMethod: 'none' })).toEqual({ kind: 'signed-out' });
    expect(parseClaudeStatus('error: unknown command').kind).toBe('unknown');
  });

  it('reads Grok Build and Antigravity', () => {
    expect(parseGrokStatus('You are not authenticated.\n').kind).toBe('signed-out');
    expect(parseGrokStatus('You are logged in with grok.com.\n\nModels')).toEqual({
      kind: 'signed-in',
      detail: 'Signed in with grok.com',
    });
    expect(parseAntigravityStatus('Signed in as me@example.test (Google OAuth).')).toEqual({
      kind: 'signed-in',
      who: 'me@example.test',
      detail: 'Google OAuth',
    });
    expect(parseAntigravityStatus("not signed in; run 'agy login'").kind).toBe('signed-out');
  });
});

it('gives the last whole sign-in link to a button and keeps it out of the text', () => {
  const printed =
    '\x1b[1mOpening\x1b[0m\r\nServing on http://localhost:1455\r\nVisit:\r\nhttps://example.test/auth?state=abc\r\n';
  expect(signInOutput(`${printed}Paste code here if prompted >`)).toEqual({
    text: 'Opening',
    asksCode: true,
    link: 'https://example.test/auth?state=abc',
  });
  expect(signInOutput('Visit https://example.test/au')).toEqual({ text: '', asksCode: false });
  expect(signInOutput('Enter this code: ABCD-1234\n')).toEqual({
    text: 'Enter this code: ABCD-1234',
    asksCode: false,
  });
});
