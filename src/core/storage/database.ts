import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

/** A released step never changes; new schema appends one. `PRAGMA user_version` counts those applied. */
const migrations: readonly string[] = [
  `CREATE TABLE port_leases (
     workspace_id TEXT PRIMARY KEY,
     block INTEGER NOT NULL UNIQUE,
     created_at INTEGER NOT NULL
   );
   CREATE TABLE recipe_approvals (
     project_id TEXT NOT NULL,
     fingerprint TEXT NOT NULL,
     approved_at INTEGER NOT NULL,
     PRIMARY KEY (project_id, fingerprint)
   );`,
  `CREATE TABLE projects (
     id TEXT PRIMARY KEY,
     root TEXT NOT NULL UNIQUE,
     name TEXT NOT NULL CHECK (name <> ''),
     created_at INTEGER NOT NULL
   );
   CREATE TABLE workspaces (
     id TEXT PRIMARY KEY,
     project_id TEXT NOT NULL REFERENCES projects (id),
     name TEXT NOT NULL CHECK (name <> ''),
     branch TEXT NOT NULL CHECK (branch <> ''),
     path TEXT NOT NULL UNIQUE,
     base_commit TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     -- NULL while the workspace is active.
     archived_at INTEGER,
     -- The setup command and files whose setup last succeeded here.
     setup_fingerprint TEXT,
     UNIQUE (project_id, name),
     UNIQUE (project_id, branch)
   );`,
  `CREATE TABLE kept_sessions (
     id TEXT PRIMARY KEY,
     workspace_id TEXT NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
     info TEXT NOT NULL
   );`,
  `ALTER TABLE workspaces ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
   UPDATE workspaces SET position = (
     SELECT COUNT(*) FROM workspaces AS earlier
     WHERE earlier.project_id = workspaces.project_id
       AND (earlier.created_at < workspaces.created_at
         OR (earlier.created_at = workspaces.created_at AND earlier.id < workspaces.id))
   );`,
  `CREATE TABLE preferences (
     key TEXT PRIMARY KEY,
     value TEXT NOT NULL
   );`,
  `CREATE TABLE delegations (
     workspace_id TEXT PRIMARY KEY REFERENCES workspaces (id) ON DELETE CASCADE,
     parent_session TEXT NOT NULL,
     parent_workspace_id TEXT NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
     delegate_session TEXT NOT NULL,
     asked_at INTEGER NOT NULL,
     created_at INTEGER NOT NULL
   );
   CREATE INDEX delegations_parent ON delegations (parent_session);`,
  // Keyed by the token's SHA-256, never the token itself.
  `CREATE TABLE delegation_tokens (
     token_hash TEXT PRIMARY KEY,
     workspace_id TEXT NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
     session_id TEXT NOT NULL,
     succeeds TEXT,
     created_at INTEGER NOT NULL
   );`,
  // 0 while the name is one Disnodo made up. Existing names count as chosen, so none is replaced.
  `ALTER TABLE workspaces ADD COLUMN named INTEGER NOT NULL DEFAULT 1;`,
  // Every terminal ends with the app now, so neither tokens nor the keep-running choice outlive it.
  `DROP TABLE IF EXISTS delegation_tokens;
   DELETE FROM preferences WHERE key = 'persistent-sessions';`,
  // Delegation was removed; its rows and index go with its table.
  `DROP TABLE IF EXISTS delegations;`,
  // A workspace's ports are computed from its ID now, so the leases go.
  `DROP TABLE IF EXISTS port_leases;`,
  `CREATE TABLE next_workspaces (
     id TEXT PRIMARY KEY,
     project_id TEXT REFERENCES projects (id),
     name TEXT NOT NULL CHECK (name <> ''),
     branch TEXT CHECK (branch <> ''),
     path TEXT NOT NULL UNIQUE,
     base_commit TEXT,
     created_at INTEGER NOT NULL,
     archived_at INTEGER,
     setup_fingerprint TEXT,
     position INTEGER NOT NULL DEFAULT 0,
     named INTEGER NOT NULL DEFAULT 1,
     CHECK ((project_id IS NULL) = (branch IS NULL)
        AND (project_id IS NULL) = (base_commit IS NULL)),
     UNIQUE (project_id, name),
     UNIQUE (project_id, branch)
   );
   INSERT INTO next_workspaces
     SELECT id, project_id, name, branch, path, base_commit, created_at, archived_at,
       setup_fingerprint, position, named FROM workspaces;
   CREATE TABLE next_kept_sessions (
     id TEXT PRIMARY KEY,
     workspace_id TEXT NOT NULL REFERENCES next_workspaces (id) ON DELETE CASCADE,
     info TEXT NOT NULL
   );
   INSERT INTO next_kept_sessions SELECT * FROM kept_sessions;
   DROP TABLE kept_sessions;
   DROP TABLE workspaces;
   ALTER TABLE next_workspaces RENAME TO workspaces;
   ALTER TABLE next_kept_sessions RENAME TO kept_sessions;
   CREATE UNIQUE INDEX standalone_task_name ON workspaces (name) WHERE project_id IS NULL;`,
  `CREATE TABLE agent_accounts (
     agent TEXT NOT NULL,
     id TEXT NOT NULL,
     name TEXT,
     who TEXT,
     pending INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL,
     PRIMARY KEY (agent, id)
   );`,
];

export const schemaVersion = migrations.length;

/** Refuses newer state and never resets damaged data; copies existing state aside before migrating. */
export function openDatabase(file: string): DatabaseSync {
  const existed = file !== ':memory:' && existsSync(file);
  const db = new DatabaseSync(file, { timeout: 2_000 });
  try {
    const version = userVersion(db);
    if (version > schemaVersion) {
      throw new Error(
        `${file} uses schema ${version}; this version of Disnodo understands up to ${schemaVersion}.`,
      );
    }
    if (version < schemaVersion) {
      const backup = `${file}.schema-${version}.bak`;
      // An interrupted attempt may have kept the copy already.
      if (existed && version > 0 && !existsSync(backup)) db.prepare('VACUUM INTO ?').run(backup);
      for (const [index, migration] of migrations.entries()) {
        if (index < version) continue;
        // Another process may have applied this step while this one waited for the lock.
        inTransaction(db, () => {
          if (userVersion(db) <= index) {
            db.exec(migration);
            db.exec(`PRAGMA user_version = ${index + 1}`);
          }
        });
      }
    }
    db.exec('PRAGMA journal_mode = WAL');
    // Per connection; SQLite defaults to unenforced.
    db.exec('PRAGMA foreign_keys = ON');
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function inTransaction<T>(db: DatabaseSync, change: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = change();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function userVersion(db: DatabaseSync): number {
  const row = db.prepare('PRAGMA user_version').get();
  const version = row?.['user_version'];
  if (typeof version !== 'number') throw new Error('Unreadable schema version');
  return version;
}
