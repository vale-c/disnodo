import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase, schemaVersion } from './database';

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

/**
 * A state file as the release before a stored order wrote it: schema 3. Two of its workspaces
 * were created in the same millisecond, and one project's rows are not in creation order.
 */
function writeSchema3(file: string): void {
  writeSchema2(file);
  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE kept_sessions (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE, info TEXT NOT NULL);
    INSERT INTO projects VALUES ('p0', '/other', 'other', 0);
    INSERT INTO workspaces VALUES ('w5', 'p1', 'tied later id', 'tied-b', '/repo/tied-b', 'abc', 7, NULL, NULL);
    INSERT INTO workspaces VALUES ('w4', 'p1', 'tied earlier id', 'tied-a', '/repo/tied-a', 'abc', 7, 9, NULL);
    INSERT INTO workspaces VALUES ('w3', 'p1', 'first made', 'first', '/repo/first', 'abc', 1, NULL, NULL);
    INSERT INTO workspaces VALUES ('w2', 'p0', 'elsewhere', 'elsewhere', '/other/elsewhere', 'abc', 5, NULL, NULL);
    PRAGMA user_version = 3;
  `);
  db.close();
}

describe('openDatabase', () => {
  it('gives each workspace the place it had when a schema 3 file moves on, and keeps a copy of the old file', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'disnodo-db-'));
    folders.push(folder);
    const file = join(folder, 'state.db');
    writeSchema3(file);
    const before = new DatabaseSync(file, { readOnly: true });
    // The order every release up to schema 3 listed a project's workspaces in.
    const was = before
      .prepare('SELECT project_id, id, name FROM workspaces ORDER BY created_at, id')
      .all();
    before.close();

    const db = openDatabase(file);
    expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: schemaVersion });
    const now = db
      .prepare('SELECT project_id, id, name, position FROM workspaces ORDER BY position')
      .all();
    for (const project of ['p0', 'p1']) {
      const own = (rows: typeof was) => rows.filter((row) => row['project_id'] === project);
      expect(own(now).map(({ id, name }) => ({ id, name }))).toEqual(
        own(was).map(({ id, name }) => ({ id, name })),
      );
      expect(own(now).map((row) => row['position'])).toEqual(own(now).map((_, index) => index));
    }
    expect(now.filter((row) => row['project_id'] === 'p1').map((row) => row['id'])).toEqual([
      'w3',
      'w1',
      'w4',
      'w5',
    ]);
    db.close();

    const copy = new DatabaseSync(`${file}.schema-3.bak`, { readOnly: true });
    expect(copy.prepare('PRAGMA user_version').get()).toEqual({ user_version: 3 });
    expect(copy.prepare('SELECT COUNT(*) AS rows FROM workspaces').get()).toEqual({ rows: 5 });
    expect(
      copy
        .prepare("SELECT name FROM pragma_table_info('workspaces') WHERE name = 'position'")
        .all(),
    ).toEqual([]);
    copy.close();
  });

  it('migrates a schema 2 file to the current schema with its rows intact and keeps a copy of the old file', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'disnodo-db-'));
    folders.push(folder);
    const file = join(folder, 'state.db');
    writeSchema2(file);

    const db = openDatabase(file);
    expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: schemaVersion });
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
    const newer = schemaVersion + 1;
    db.exec(`PRAGMA user_version = ${newer}`);
    db.close();
    expect(() => openDatabase(file)).toThrow(new RegExp(`schema ${newer}`));

    const left = new DatabaseSync(file, { readOnly: true });
    expect(left.prepare('PRAGMA user_version').get()).toEqual({ user_version: newer });
    expect(
      left.prepare("SELECT name FROM sqlite_master WHERE name = 'kept_sessions'").all(),
    ).toEqual([{ name: 'kept_sessions' }]);
    left.close();
    expect(existsSync(`${file}.schema-${newer}.bak`)).toBe(false);
  });
});
