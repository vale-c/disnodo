#!/usr/bin/env node
// The sign-in half of a stand-in agent CLI: `account-cli.mjs <agent> <the CLI's own words>`. Who is
// signed in is the text of `credential` in the CLI's home. A login prints a link, then waits for a
// code; the code is who signs in, and `refuse` fails.
import { Buffer } from 'node:buffer';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline';

const [agent, ...words] = process.argv.slice(2);
const variable = { claude: 'CLAUDE_CONFIG_DIR', codex: 'CODEX_HOME', grok: 'GROK_HOME' }[agent];
const home = process.env[variable ?? 'AGY_TEST_HOME'] ?? join(homedir(), `.${agent}`);
const file = join(home, 'credential');
const who = () => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
};
const say = (text) => process.stdout.write(`${text}\n`);
const said = words.filter((word) => word !== '--no-daemon' && word !== 'auth').join(' ');

if (said === 'logout') {
  rmSync(file, { force: true });
  say('Logged out.');
} else if (said === 'login') {
  say('\x1b[1mOpening your browser.\x1b[0m If it does not open, visit:');
  say(`https://sign-in.example.test/${agent}?state=${Buffer.from(home).toString('base64url')}`);
  process.stdout.write('Paste code here if prompted > ');
  createInterface({ input: process.stdin }).on('line', (code) => {
    if (code === 'refuse') {
      say('\nInvalid code. Please try again.');
      process.exit(1);
    }
    mkdirSync(home, { recursive: true });
    writeFileSync(file, code, { mode: 0o600 });
    say('\nLogin successful.');
    process.exit(0);
  });
} else if (said === 'status') {
  const key = process.env.ANTHROPIC_API_KEY ? { apiKeySource: 'ANTHROPIC_API_KEY' } : {};
  const signedIn = {
    loggedIn: true,
    authMethod: 'claude.ai',
    email: who(),
    subscriptionType: 'max',
  };
  say(JSON.stringify(who() ? { ...signedIn, ...key } : { loggedIn: false, authMethod: 'none' }));
  process.exitCode = who() ? 0 : 1;
} else if (said === 'login --status') {
  say(who() ? `Signed in as ${who()} (Google OAuth).` : "not signed in; run 'agy login'");
  process.exitCode = who() ? 0 : 1;
} else if (said === 'models') {
  say(who() ? 'You are logged in with grok.com.' : 'You are not authenticated.');
} else if (said.startsWith('app-server')) {
  createInterface({ input: process.stdin }).on('line', (line) => {
    const { id, method } = JSON.parse(line);
    if (id === undefined) return;
    const account = who() ? { type: 'chatgpt', email: who(), planType: 'plus' } : null;
    const quota = { primary: { usedPercent: 92, windowDurationMins: 300 } };
    const result = {
      initialize: {},
      'account/read': { account },
      'account/rateLimits/read': { rateLimits: quota },
      'account/usage/read': {},
    }[method];
    say(JSON.stringify({ id, result }));
  });
}
