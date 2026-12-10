#!/usr/bin/env node
// A stand-in Codex CLI: appends its arguments to $CODEX_ARGS_LOG and, unless resuming, records a
// session as Codex does (a rollout under $CODEX_HOME, id in $CODEX_ARGS_LOG.id). Then status-agent.
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--version') {
  process.stdout.write('codex-cli 0.98.0\n');
  process.exit(0);
}
appendFileSync(process.env.CODEX_ARGS_LOG, `${JSON.stringify(args)}\n`);
if (!args.includes('resume')) {
  const now = new Date();
  const two = (n) => String(n).padStart(2, '0');
  const folder = join(
    process.env.CODEX_HOME,
    'sessions',
    String(now.getFullYear()),
    two(now.getMonth() + 1),
    two(now.getDate()),
  );
  mkdirSync(folder, { recursive: true });
  const id = `${randomUUID().slice(0, 14)}7${randomUUID().slice(15)}`;
  writeFileSync(`${process.env.CODEX_ARGS_LOG}.id`, id);
  const meta = {
    timestamp: now.toISOString(),
    type: 'session_meta',
    payload: { id, timestamp: now.toISOString(), cwd: process.cwd(), originator: 'codex-tui' },
  };
  writeFileSync(join(folder, `rollout-${now.getTime()}-${id}.jsonl`), `${JSON.stringify(meta)}\n`);
}
await import('./status-agent.mjs');
