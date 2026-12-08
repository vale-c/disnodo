import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findCodexSession } from './codex-sessions';

let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'disnodo-codex-home-'));
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

const cwd = '/work/space';
const launched = Date.now() - 60_000;
const ids = {
  ours: '01a25667-3286-7060-8940-67fe1fe9ad9a',
  other: '01a25668-0000-7000-8000-000000000002',
  older: '01a25669-0000-7000-8000-000000000003',
};

/** A rollout file as Codex writes it: session metadata first, then the conversation. */
async function rollout(
  id: string,
  meta: { cwd?: string; at?: number; originator?: string; extra?: object } = {},
): Promise<void> {
  const at = new Date(meta.at ?? launched + 1_000);
  const folder = await dayFolder(at);
  const file = join(
    folder,
    `rollout-${at.toISOString().slice(0, 19).replace(/:/g, '-')}-${id}.jsonl`,
  );
  const first = {
    timestamp: at.toISOString(),
    type: 'session_meta',
    payload: {
      id,
      timestamp: at.toISOString(),
      cwd: meta.cwd ?? cwd,
      originator: meta.originator ?? 'codex-tui',
      source: 'cli',
      base_instructions: { text: 'x'.repeat(100_000) },
      ...meta.extra,
    },
  };
  const turn = { type: 'response_item', payload: { content: 'never read' } };
  await writeFile(file, `${JSON.stringify(first)}\n${JSON.stringify(turn)}\n`);
  // Written to since launch, as a session still in use elsewhere would be.
  const touched = new Date(Math.max(at.getTime(), launched + 1_000));
  await utimes(file, touched, touched);
}

async function dayFolder(at: Date): Promise<string> {
  const folder = join(
    home,
    'sessions',
    String(at.getFullYear()),
    String(at.getMonth() + 1).padStart(2, '0'),
    String(at.getDate()).padStart(2, '0'),
  );
  await mkdir(folder, { recursive: true });
  return folder;
}

const find = (claimed: string[] = []) =>
  findCodexSession({ home, cwd, since: launched, claimed: new Set(claimed) });

describe('findCodexSession', () => {
  it('finds the one interactive session started in the folder since launch', async () => {
    expect(find()).toBeUndefined();
    await rollout(ids.ours);
    await rollout(ids.older, { at: launched - 5_000 });
    await rollout(ids.other, { cwd: '/elsewhere' });
    expect(find()).toBe(ids.ours);
  });

  it('ignores `codex exec`, other clients and subagents', async () => {
    await rollout(ids.ours);
    await rollout(ids.other, { originator: 'codex_exec' });
    await rollout(ids.older, {
      extra: { thread_source: 'subagent', source: { subagent: { thread_spawn: {} } } },
    });
    expect(find()).toBe(ids.ours);
  });

  it('finds nothing when two sessions could be this one', async () => {
    await rollout(ids.ours);
    await rollout(ids.other, { at: launched + 2_000 });
    expect(find()).toBeUndefined();
    // One that another Disnodo session already holds is not a candidate.
    expect(find([ids.other])).toBe(ids.ours);
  });

  it('refuses a malformed first line', async () => {
    const folder = await dayFolder(new Date());
    await writeFile(join(folder, 'rollout-cut-short.jsonl'), '{"type":"session_meta"');
    await writeFile(join(folder, 'rollout-not-json.jsonl'), 'nope\n');
    await rollout(ids.ours, { extra: { id: 'not-a-uuid' } });
    expect(find()).toBeUndefined();
  });
});
