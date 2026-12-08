#!/usr/bin/env node
// A stand-in for an agent CLI that reports its status with OSC 7501.
//
// At startup it sends the terminal queries Claude Code 2.1.337 sends, in the
// same order, and prints whether the terminal supports the Program Status
// Protocol the way Claude Code decides it: the 7501 reply must arrive before
// the reply to the device-attributes query sent right after the 7501 query.
//
// Then each line it reads (ending in Enter) is a command:
//   state=...      emit `OSC 7501 ; <line> ST` verbatim
//   ask <kind> <text>  print <text> as a question and report a blocked request of that
//                  kind with the same words; the next single key, with no Enter, answers it
//                  and the agent goes back to working
//   after <ms> <command>  run the command once <ms> have passed, as an agent finishes a turn
//                  while the developer looks elsewhere
//   args           print the arguments it was started with, such as a session to resume
//   sh <command>   run the command in /bin/sh with this agent's environment and print its
//                  output, as an agent runs a tool
//   quit           say bye and exit normally
//
// Started with only `--version`, it prints a version and exits.
import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import process from 'node:process';
import { clearTimeout, setTimeout } from 'node:timers';

// Answers `--version` as Claude Code does, and starts no session.
if (process.argv.length === 3 && process.argv[2] === '--version') {
  process.stdout.write('2.1.337 (Claude Code)\n');
  process.exit(0);
}

const esc = '\x1b';
const st = `${esc}\\`;
// Replies to device-attributes queries start with ESC.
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
    // Replies come first; commands only after the second device-attributes reply.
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
