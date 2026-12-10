import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase, schemaVersion } from './database';
import type { WorkspaceId } from '@shared/workspace';
import { Catalog } from '../workspace/catalog';
import { Preferences } from './preferences';

const folders: string[] = [];
afterEach(async () => {
  await Promise.all(
    folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })),
  );
});

async function stateFile(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), 'disnodo-db-'));
  folders.push(folder);
  return join(folder, 'state.db');
}

const schema1 = `
  CREATE TABLE port_leases (workspace_id TEXT PRIMARY KEY, block INTEGER NOT NULL UNIQUE, created_at INTEGER NOT NULL);
  CREATE TABLE recipe_approvals (project_id TEXT NOT NULL, fingerprint TEXT NOT NULL, approved_at INTEGER NOT NULL, PRIMARY KEY (project_id, fingerprint));
  INSERT INTO port_leases VALUES ('w1', 3, 1);`;

const schema2 = `
  CREATE TABLE projects (id TEXT PRIMARY KEY, root TEXT NOT NULL UNIQUE, name TEXT NOT NULL CHECK (name <> ''), created_at INTEGER NOT NULL);
  CREATE TABLE workspaces (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects (id),
    name TEXT NOT NULL CHECK (name <> ''), branch TEXT NOT NULL CHECK (branch <> ''),
    path TEXT NOT NULL UNIQUE, base_commit TEXT NOT NULL, created_at INTEGER NOT NULL,
    archived_at INTEGER, setup_fingerprint TEXT, UNIQUE (project_id, name), UNIQUE (project_id, branch)
  );
  INSERT INTO projects VALUES ('p1', '/repo', 'repo', 1);
  INSERT INTO workspaces VALUES ('w1', 'p1', 'one', 'one', '/repo/one', 'abc', 2, NULL, NULL);`;

// Two workspaces created in the same millisecond, and a project whose rows are not in creation order.
const schema3 = `
  CREATE TABLE kept_sessions (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE, info TEXT NOT NULL);
  INSERT INTO projects VALUES ('p0', '/other', 'other', 0);
  INSERT INTO workspaces VALUES ('w5', 'p1', 'tied later id', 'tied-b', '/repo/tied-b', 'abc', 7, NULL, NULL);
  INSERT INTO workspaces VALUES ('w4', 'p1', 'tied earlier id', 'tied-a', '/repo/tied-a', 'abc', 7, 9, NULL);
  INSERT INTO workspaces VALUES ('w3', 'p1', 'first made', 'first', '/repo/first', 'abc', 1, NULL, NULL);
  INSERT INTO workspaces VALUES ('w2', 'p0', 'elsewhere', 'elsewhere', '/other/elsewhere', 'abc', 5, NULL, NULL);`;

const names = (db: DatabaseSync, table: string) =>
  db.prepare('SELECT name FROM sqlite_master WHERE name = ?').all(table);

const releases = [
  {
    from: 1,
    seed: (db: DatabaseSync) => {
      db.exec(schema1);
    },
    migrated: (db: DatabaseSync) => {
      expect(names(db, 'port_leases')).toEqual([]);
      expect(names(db, 'recipe_approvals')).toEqual([{ name: 'recipe_approvals' }]);
    },
    copy: (db: DatabaseSync) => {
      expect(db.prepare('SELECT workspace_id, block FROM port_leases').all()).toEqual([
        { workspace_id: 'w1', block: 3 },
      ]);
    },
  },
  {
    from: 2,
    seed: (db: DatabaseSync) => {
      db.exec(schema1 + schema2);
    },
    migrated: (db: DatabaseSync) => {
      expect(db.prepare('SELECT id, name FROM workspaces').all()).toEqual([
        { id: 'w1', name: 'one' },
      ]);
      expect(db.prepare('SELECT * FROM kept_sessions').all()).toEqual([]);
    },
    copy: (db: DatabaseSync) => {
      expect(db.prepare('SELECT id FROM workspaces').all()).toEqual([{ id: 'w1' }]);
      expect(names(db, 'kept_sessions')).toEqual([]);
    },
  },
  {
    from: 3,
    seed: (db: DatabaseSync) => {
      db.exec(schema1 + schema2 + schema3);
    },
    migrated: (db: DatabaseSync) => {
      const rows = db
        .prepare('SELECT project_id, id, position FROM workspaces ORDER BY position')
        .all();
      for (const project of ['p0', 'p1']) {
        const own = rows.filter((row) => row['project_id'] === project);
        expect(own.map((row) => row['position'])).toEqual(own.map((_, index) => index));
      }
      expect(rows.filter((row) => row['project_id'] === 'p1').map((row) => row['id'])).toEqual([
        'w3',
        'w1',
        'w4',
        'w5',
      ]);
    },
    copy: (db: DatabaseSync) => {
      expect(db.prepare('SELECT COUNT(*) AS rows FROM workspaces').get()).toEqual({ rows: 5 });
      expect(
        db
          .prepare("SELECT name FROM pragma_table_info('workspaces') WHERE name = 'position'")
          .all(),
      ).toEqual([]);
    },
  },
  {
    from: 4,
    seed: (db: DatabaseSync) => {
      db.exec(schema1 + schema2);
      db.exec(`
        CREATE TABLE kept_sessions (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE, info TEXT NOT NULL);
        ALTER TABLE workspaces ADD COLUMN position INTEGER NOT NULL DEFAULT 0;`);
    },
    migrated: (db: DatabaseSync) => {
      const preferences = new Preferences(db);
      preferences.set('editor', 'cursor');
      expect(preferences.get('editor')).toBe('cursor');
      expect(db.prepare('SELECT id, name, position FROM workspaces').all()).toEqual([
        { id: 'w1', name: 'one', position: 0 },
      ]);
    },
    copy: (db: DatabaseSync) => {
      expect(names(db, 'preferences')).toEqual([]);
    },
  },
];

describe('openDatabase', () => {
  it.each(releases)(
    'migrates a schema $from file with its rows intact and keeps a copy of the old file',
    async ({ from, seed, migrated, copy }) => {
      const file = await stateFile();
      const old = new DatabaseSync(file);
      seed(old);
      old.exec(`PRAGMA user_version = ${from}`);
      old.close();

      const db = openDatabase(file);
      expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: schemaVersion });
      migrated(db);
      db.close();

      const backup = new DatabaseSync(`${file}.schema-${from}.bak`, { readOnly: true });
      expect(backup.prepare('PRAGMA user_version').get()).toEqual({ user_version: from });
      copy(backup);
      backup.close();
      expect(existsSync(`${file}.schema-${from + 1}.bak`)).toBe(false);
    },
  );

  it('keeps every workspace name, branch and folder, and counts the names as chosen', async () => {
    const file = await stateFile();
    const before = openDatabase(file);
    before.exec(`
      INSERT INTO projects VALUES ('p', '/repo', 'repo', 1);
      INSERT INTO workspaces (id, project_id, name, branch, path, base_commit, created_at)
        VALUES ('w1', 'p', 'Fix login', 'Feature/Login', '/w/fix-login', 'x', 1);
      ALTER TABLE workspaces DROP COLUMN named;
      PRAGMA user_version = 7;`);
    before.close();

    const db = openDatabase(file);
    const catalog = new Catalog(db);
    expect(catalog.retitleWorkspace('w1' as WorkspaceId, 'A better title')).toBe(false);
    expect(catalog.workspace('w1' as WorkspaceId)).toMatchObject({
      name: 'Fix login',
      branch: 'Feature/Login',
      path: '/w/fix-login',
      named: true,
    });
    db.close();
  });

  it('drops the delegation tables and keeps the workspaces they named', async () => {
    const file = await stateFile();
    const before = openDatabase(file);
    before.exec(`
      INSERT INTO projects VALUES ('p', '/repo', 'repo', 1);
      INSERT INTO workspaces (id, project_id, name, branch, path, base_commit, created_at)
        VALUES ('w1', 'p', 'Fix login', 'fix-login', '/w/fix-login', 'x', 1);
      CREATE TABLE delegations (
        workspace_id TEXT PRIMARY KEY REFERENCES workspaces (id) ON DELETE CASCADE,
        parent_session TEXT NOT NULL,
        parent_workspace_id TEXT NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
        delegate_session TEXT NOT NULL,
        asked_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX delegations_parent ON delegations (parent_session);
      CREATE TABLE delegation_tokens (
        token_hash TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
        session_id TEXT NOT NULL,
        succeeds TEXT,
        created_at INTEGER NOT NULL
      );
      INSERT INTO delegations VALUES ('w1', 's1', 'w1', 's2', 2, 2);
      INSERT INTO delegation_tokens VALUES ('hash', 'w1', 's1', NULL, 2);
      PRAGMA user_version = 8;`);
    before.close();

    const db = openDatabase(file);
    for (const name of ['delegations', 'delegations_parent', 'delegation_tokens']) {
      expect(names(db, name)).toEqual([]);
    }
    expect(db.prepare('SELECT id, name FROM workspaces').all()).toEqual([
      { id: 'w1', name: 'Fix login' },
    ]);
    db.close();
    const backup = new DatabaseSync(`${file}.schema-8.bak`, { readOnly: true });
    expect(backup.prepare('SELECT workspace_id FROM delegations').all()).toEqual([
      { workspace_id: 'w1' },
    ]);
    backup.close();
  });

  it('drops the port leases and keeps the workspaces they named', async () => {
    const file = await stateFile();
    const before = openDatabase(file);
    before.exec(`
      INSERT INTO projects VALUES ('p', '/repo', 'repo', 1);
      INSERT INTO workspaces (id, project_id, name, branch, path, base_commit, created_at)
        VALUES ('w1', 'p', 'Fix login', 'fix-login', '/w/fix-login', 'x', 1);
      CREATE TABLE port_leases (
        workspace_id TEXT PRIMARY KEY,
        block INTEGER NOT NULL UNIQUE,
        created_at INTEGER NOT NULL
      );
      INSERT INTO port_leases VALUES ('w1', 3, 2);
      PRAGMA user_version = 10;`);
    before.close();

    const db = openDatabase(file);
    expect(names(db, 'port_leases')).toEqual([]);
    expect(db.prepare('SELECT id, name FROM workspaces').all()).toEqual([
      { id: 'w1', name: 'Fix login' },
    ]);
    db.close();
    const backup = new DatabaseSync(`${file}.schema-10.bak`, { readOnly: true });
    expect(backup.prepare('SELECT workspace_id, block FROM port_leases').all()).toEqual([
      { workspace_id: 'w1', block: 3 },
    ]);
    backup.close();
  });

  it('refuses a file from a newer schema and leaves it as it was', async () => {
    const file = await stateFile();
    const db = openDatabase(file);
    const newer = schemaVersion + 1;
    db.exec(`PRAGMA user_version = ${newer}`);
    db.close();
    expect(() => openDatabase(file)).toThrow(new RegExp(`schema ${newer}`));

    const left = new DatabaseSync(file, { readOnly: true });
    expect(left.prepare('PRAGMA user_version').get()).toEqual({ user_version: newer });
    expect(names(left, 'kept_sessions')).toEqual([{ name: 'kept_sessions' }]);
    left.close();
    expect(existsSync(`${file}.schema-${newer}.bak`)).toBe(false);
  });

  it('refuses a damaged file and leaves it untouched', async () => {
    const file = await stateFile();
    const garbage = Buffer.from('not a database, but someone’s data'.repeat(200));
    await writeFile(file, garbage);
    expect(() => openDatabase(file)).toThrow();
    expect(await readFile(file)).toEqual(garbage);
  });

  it('lets two processes create the same fresh file at once', async () => {
    const file = await stateFile();
    // While this holds the write lock, both processes read the empty schema, then wait.
    const holder = new DatabaseSync(file);
    holder.exec('BEGIN IMMEDIATE');
    const source = `
      const { openDatabase } = await import(process.argv[1]);
      console.log('opening');
      try {
        openDatabase(process.argv[2]).close();
        console.log('opened');
      } catch (error) {
        console.log(error.message);
      }`;
    const module = new URL('./database.ts', import.meta.url).href;
    const opens = [0, 1].map(() => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', source, module, file]);
      let output = '';
      child.stdout.setEncoding('utf8').on('data', (chunk: string) => (output += chunk));
      const closed = new Promise((resolve) => child.once('close', resolve));
      const opening = (async () => {
        while (!output.includes('opening') && child.exitCode === null) await delay(10);
      })();
      return { opening, outcome: closed.then(() => output.trim().split('\n').at(-1)) };
    });
    try {
      await Promise.all(opens.map(({ opening }) => opening));
      await delay(150);
    } finally {
      holder.exec('ROLLBACK');
      holder.close();
    }
    expect(await Promise.all(opens.map(({ outcome }) => outcome))).toEqual(['opened', 'opened']);
  });
});
