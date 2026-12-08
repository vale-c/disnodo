#!/usr/bin/env node
// A stand-in for the Codex CLI. It appends its arguments to $CODEX_ARGS_LOG, one JSON array per
// run. Started without `resume`, it records a new session the way Codex does, as a rollout file
// under $CODEX_HOME whose first line describes the session, and writes the session's id to
// $CODEX_ARGS_LOG.id. Then it behaves as status-agent.mjs.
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
if (args[0] !== 'resume') {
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
  // A version-7 UUID, as Codex's are.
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
