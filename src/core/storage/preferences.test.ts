import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from './database';
import { Preferences } from './preferences';

let folder: string;
afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

describe('Preferences', () => {
  it('keeps the last value set for a name across a restart', async () => {
    folder = await mkdtemp(join(tmpdir(), 'disnodo-preferences-'));
    const file = join(folder, 'state.db');
    let db = openDatabase(file);
    const preferences = new Preferences(db);
    expect(preferences.get('editor')).toBeUndefined();
    preferences.set('editor', 'vscode');
    preferences.set('editor', 'zed');
    db.close();

    db = openDatabase(file);
    expect(new Preferences(db).get('editor')).toBe('zed');
    db.close();
  });

  it('gives a state file from before preferences a place for them, and keeps what it held', async () => {
    folder = await mkdtemp(join(tmpdir(), 'disnodo-preferences-'));
    const file = join(folder, 'state.db');
    // Schema 4 as its release wrote it, reached by undoing the steps since.
    let db = openDatabase(file);
    db.exec(`
      INSERT INTO projects VALUES ('p1', '/repo', 'repo', 1);
      INSERT INTO workspaces (id, project_id, name, branch, path, base_commit, created_at, position)
        VALUES ('w1', 'p1', 'one', 'one', '/repo/one', 'abc', 2, 0);
      DROP TABLE delegation_tokens;
      DROP TABLE delegations;
      DROP TABLE preferences;
      PRAGMA user_version = 4;
    `);
    db.close();

    db = openDatabase(file);
    const preferences = new Preferences(db);
    expect(preferences.get('editor')).toBeUndefined();
    preferences.set('editor', 'cursor');
    expect(preferences.get('editor')).toBe('cursor');
    expect(db.prepare('SELECT id, name, position FROM workspaces').all()).toEqual([
      { id: 'w1', name: 'one', position: 0 },
    ]);
    db.close();

    const copy = new DatabaseSync(`${file}.schema-4.bak`, { readOnly: true });
    expect(copy.prepare('PRAGMA user_version').get()).toEqual({ user_version: 4 });
    expect(copy.prepare("SELECT name FROM sqlite_master WHERE name = 'preferences'").all()).toEqual(
      [],
    );
    copy.close();
  });
});
