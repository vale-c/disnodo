import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { TerminalSessionId } from '@shared/terminal';
import type { WorkspaceId } from '@shared/workspace';
import { openDatabase } from '../core/storage/database';
import { KeptDelegations } from './delegation-store';

let folder: string;
afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

const session = (id: string) => id as TerminalSessionId;
const workspace = (id: string) => id as WorkspaceId;

describe('KeptDelegations', () => {
  it('migrates a schema 5 file with a backup, follows a resumed session, and goes with a workspace', async () => {
    folder = await mkdtemp(join(tmpdir(), 'disnodo-delegations-'));
    const file = join(folder, 'state.db');
    let db = openDatabase(file);
    db.exec(`
      INSERT INTO projects VALUES ('p', '/repo', 'repo', 1);
      INSERT INTO workspaces (id, project_id, name, branch, path, base_commit, created_at)
        VALUES ('parent', 'p', 'parent', 'parent', '/repo/a', 'x', 1),
               ('child', 'p', 'child', 'child', '/repo/b', 'x', 2),
               ('other', 'p', 'other', 'other', '/repo/c', 'x', 3);
      DROP TABLE delegation_tokens;
      DROP TABLE delegations;
      ALTER TABLE workspaces DROP COLUMN named;
      PRAGMA user_version = 5;
    `);
    db.close();

    db = openDatabase(file);
    expect(existsSync(`${file}.schema-5.bak`)).toBe(true);
    const store = new KeptDelegations(db);
    const link = (child: string, delegate: string) => ({
      parentSession: session('s1'),
      parentWorkspaceId: workspace('parent'),
      workspaceId: workspace(child),
      delegateSession: session(delegate),
      askedAt: 5,
    });
    store.add(link('child', 'd1'));
    store.add(link('other', 'd2'));
    store.asked(workspace('child'), 9);
    // s2 resumes s1, and d3 resumes the delegate d1.
    store.succeed(session('s1'), session('s2'));
    store.succeed(session('d1'), session('d3'));
    db.close();

    db = openDatabase(file);
    const again = new KeptDelegations(db);
    expect(again.all()).toEqual([
      { ...link('child', 'd3'), parentSession: 's2', askedAt: 9 },
      { ...link('other', 'd2'), parentSession: 's2' },
    ]);
    db.exec("DELETE FROM workspaces WHERE id = 'other'");
    expect(again.all().map(({ workspaceId }) => workspaceId)).toEqual(['child']);
    db.exec("DELETE FROM workspaces WHERE id = 'parent'");
    expect(again.all()).toEqual([]);
    db.close();
  });
});
