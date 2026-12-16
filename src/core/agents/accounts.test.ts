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
    const { env: own } = await store.launch('claude', store.add('claude'), env);
    const home = own['CLAUDE_CONFIG_DIR'] ?? '';
    expect(home.startsWith(homes())).toBe(true);
    expect(statSync(home).mode & 0o777).toBe(0o700);
    expect(lstatSync(join(home, 'settings.json')).isSymbolicLink()).toBe(true);
    expect(lstatSync(join(home, 'projects')).isSymbolicLink()).toBe(true);
    expect(existsSync(join(home, '.credentials.json'))).toBe(false);
  });

  it('never replaces what the CLI wrote into its home', async () => {
    const id = store.add('claude');
    const home = (await store.launch('claude', id, env)).env['CLAUDE_CONFIG_DIR'] ?? '';
    rmSync(join(home, 'settings.json'));
    writeFileSync(join(home, 'settings.json'), 'own');
    writeFileSync(join(home, '.claude.json'), 'own');
    await store.launch('claude', id, env);
    expect(readFileSync(join(home, 'settings.json'), 'utf8')).toBe('own');
    expect(readFileSync(join(home, '.claude.json'), 'utf8')).toBe('own');
  });

  it("wins over the shell's own variables, aliases and keys", async () => {
    const id = store.add('claude');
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
    const id = store.add('claude');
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
    const id = store.add('claude');
    await store.remove('claude', id, async () => {
      await expect(store.launch('claude', id, env)).rejects.toThrow('was removed');
    });
  });
});

it('keeps accounts, names and the active one across a restart', () => {
  const work = store.add('codex');
  const other = store.add('codex');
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

it('refuses a second Antigravity account, and an account of another agent', () => {
  expect(() => store.add('antigravity')).toThrow('one sign-in');
  const codex = store.add('codex');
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
