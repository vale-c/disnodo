import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from './database';

const folders: string[] = [];
afterEach(async () => {
  await Promise.all(
    folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })),
  );
});

/** A state file as the release before kept sessions wrote it: schema 2. */
function writeSchema2(file: string): void {
  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE port_leases (workspace_id TEXT PRIMARY KEY, block INTEGER NOT NULL UNIQUE, created_at INTEGER NOT NULL);
    CREATE TABLE recipe_approvals (project_id TEXT NOT NULL, fingerprint TEXT NOT NULL, approved_at INTEGER NOT NULL, PRIMARY KEY (project_id, fingerprint));
    CREATE TABLE projects (id TEXT PRIMARY KEY, root TEXT NOT NULL UNIQUE, name TEXT NOT NULL CHECK (name <> ''), created_at INTEGER NOT NULL);
    CREATE TABLE workspaces (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects (id),
      name TEXT NOT NULL CHECK (name <> ''), branch TEXT NOT NULL CHECK (branch <> ''),
      path TEXT NOT NULL UNIQUE, base_commit TEXT NOT NULL, created_at INTEGER NOT NULL,
      archived_at INTEGER, setup_fingerprint TEXT, UNIQUE (project_id, name), UNIQUE (project_id, branch)
    );
    INSERT INTO projects VALUES ('p1', '/repo', 'repo', 1);
    INSERT INTO workspaces VALUES ('w1', 'p1', 'one', 'one', '/repo/one', 'abc', 2, NULL, NULL);
    PRAGMA user_version = 2;
  `);
  db.close();
}

describe('openDatabase', () => {
  it('migrates a schema 2 file to 3 with its rows intact and keeps a copy of the old file', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'disnodo-db-'));
    folders.push(folder);
    const file = join(folder, 'state.db');
    writeSchema2(file);

    const db = openDatabase(file);
    expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 3 });
    expect(db.prepare('SELECT id, name FROM workspaces').all()).toEqual([
      { id: 'w1', name: 'one' },
    ]);
    expect(db.prepare('SELECT * FROM kept_sessions').all()).toEqual([]);
    db.close();

    const copy = new DatabaseSync(`${file}.schema-2.bak`, { readOnly: true });
    expect(copy.prepare('PRAGMA user_version').get()).toEqual({ user_version: 2 });
    expect(copy.prepare('SELECT id FROM workspaces').all()).toEqual([{ id: 'w1' }]);
    expect(
      copy.prepare("SELECT name FROM sqlite_master WHERE name = 'kept_sessions'").all(),
    ).toEqual([]);
    copy.close();
    expect(existsSync(`${file}.schema-3.bak`)).toBe(false);
  });

  it('refuses a file from a newer schema and leaves it as it was', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'disnodo-db-'));
    folders.push(folder);
    const file = join(folder, 'state.db');
    const db = openDatabase(file);
    db.exec('PRAGMA user_version = 4');
    db.close();
    expect(() => openDatabase(file)).toThrow(/schema 4/);

    const left = new DatabaseSync(file, { readOnly: true });
    expect(left.prepare('PRAGMA user_version').get()).toEqual({ user_version: 4 });
    expect(
      left.prepare("SELECT name FROM sqlite_master WHERE name = 'kept_sessions'").all(),
    ).toEqual([{ name: 'kept_sessions' }]);
    left.close();
    expect(existsSync(`${file}.schema-4.bak`)).toBe(false);
  });
});
