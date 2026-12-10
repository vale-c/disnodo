#!/usr/bin/env node
// A stand-in agent CLI with bracketed paste on: it logs every byte it reads to the file it is given.
import { appendFileSync } from 'node:fs';
import process from 'node:process';

const [log] = process.argv.slice(2);
if (!log) throw new Error('usage: paste-agent.mjs <log file>');

process.stdin.setRawMode(true);
process.stdout.write('\x1b[?2004hpaste agent ready\r\n> ');
process.stdin.on('data', (chunk) => {
  appendFileSync(log, chunk);
  const text = chunk
    .toString('utf8')
    .replaceAll('\x1b[200~', '')
    .replaceAll('\x1b[201~', '')
    .replace(/\r?\n/g, '\r\n  ');
  process.stdout.write(text === '\r' ? '\r\n(submitted)\r\n> ' : text);
});
