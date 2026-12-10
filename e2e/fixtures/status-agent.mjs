#!/usr/bin/env node
// A stand-in agent CLI. It probes for OSC 7501 as Claude Code 2.1.337 does: supported only if the
// 7501 reply comes before the reply to the device-attributes query sent after it. Then each line
// is a command: `state=...` (emitted as OSC 7501), `ask <kind> <text>` (blocked until one key),
// `after <ms> <command>`, `args`, `sh <command>` (runs it, prints the output), `quit`.
import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import process from 'node:process';
import { clearTimeout, setTimeout } from 'node:timers';

if (process.argv.length === 3 && process.argv[2] === '--version') {
  process.stdout.write('2.1.337 (Claude Code)\n');
  process.exit(0);
}

const esc = '\x1b';
const st = `${esc}\\`;
// eslint-disable-next-line no-control-regex
const da1Reply = /\x1b\[\?[\d;]*c/g;
const statusReply = `${esc}]7501;?`;

process.stdin.setRawMode(true);
process.stdin.setEncoding('utf8');
process.stdout.write(`${esc}]11;?\x07${esc}[c${esc}[>0q${esc}[?u${esc}]7501;?${st}${esc}[c`);

let replies = '';
let decided = false;
let line = '';
let asking = false;

const decide = (supported) => {
  decided = true;
  process.stdout.write(`status protocol ${supported ? 'supported' : 'unsupported'}\r\n> `);
};
// With no device-attributes replies at all, a 7501 reply alone counts, as it does for Claude Code.
const timeout = setTimeout(() => decide(replies.includes(statusReply)), 2_000);

process.stdin.on('data', (chunk) => {
  if (!decided) {
    replies += chunk;
    const sentinel = [...replies.matchAll(da1Reply)][1];
    if (sentinel === undefined) return;
    clearTimeout(timeout);
    const status = replies.indexOf(statusReply);
    decide(status >= 0 && status < sentinel.index);
    chunk = replies.slice(sentinel.index + sentinel[0].length);
  }
  for (const char of chunk) {
    if (asking) {
      asking = false;
      process.stdout.write(`${esc}]7501;state=working${st}\r\nanswered ${char}\r\n> `);
      continue;
    }
    if (char !== '\r') {
      line += char;
      continue;
    }
    run(line.trim());
    line = '';
  }
});

function run(command) {
  const [verb, ...rest] = command.split(' ');
  if (verb === 'quit') {
    process.stdout.write('bye\r\n');
    process.exit(0);
  }
  if (verb === 'args') {
    process.stdout.write(`args ${process.argv.slice(2).join(' ')}\r\n> `);
    return;
  }
  if (verb === 'sh') {
    const ran = spawnSync('/bin/sh', ['-c', rest.join(' ')], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    process.stdout.write(`${(ran.stdout + ran.stderr).replaceAll('\n', '\r\n')}> `);
    return;
  }
  if (verb === 'after') {
    const [ms, ...next] = rest;
    setTimeout(() => run(next.join(' ')), Number(ms));
    process.stdout.write(`ok ${command}\r\n> `);
    return;
  }
  if (verb === 'ask') {
    const [kind, ...words] = rest;
    const text = words.join(' ');
    const message = Buffer.from(text).toString('base64');
    asking = true;
    process.stdout.write(
      `${esc}]7501;state=blocked:kind=${kind}:msg=${message}${st}\r\n${text} (any key) `,
    );
    return;
  }
  if (verb.startsWith('state=')) process.stdout.write(`${esc}]7501;${command}${st}`);
  process.stdout.write(`ok ${command}\r\n> `);
}
