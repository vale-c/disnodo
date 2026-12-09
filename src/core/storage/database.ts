import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

/**
 * Ordered schema steps. A released step never changes; new schema appends a
 * step. `PRAGMA user_version` records how many have been applied.
 */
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
  // `info` is JSON.
  `CREATE TABLE kept_sessions (
     id TEXT PRIMARY KEY,
     workspace_id TEXT NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
     info TEXT NOT NULL
   );`,
  // A workspace's place among its project's workspaces. The rows keep the order they had,
  // which was by creation.
  `ALTER TABLE workspaces ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
   UPDATE workspaces SET position = (
     SELECT COUNT(*) FROM workspaces AS earlier
     WHERE earlier.project_id = workspaces.project_id
       AND (earlier.created_at < workspaces.created_at
         OR (earlier.created_at = workspaces.created_at AND earlier.id < workspaces.id))
   );`,
  // The user's small durable choices, by name.
  `CREATE TABLE preferences (
     key TEXT PRIMARY KEY,
     value TEXT NOT NULL
   );`,
  // Work an agent session handed to another: the delegating session's record, and the
  // delegate's workspace and session.
  `CREATE TABLE delegations (
     workspace_id TEXT PRIMARY KEY REFERENCES workspaces (id) ON DELETE CASCADE,
     parent_session TEXT NOT NULL,
     parent_workspace_id TEXT NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
     delegate_session TEXT NOT NULL,
     asked_at INTEGER NOT NULL,
     created_at INTEGER NOT NULL
   );
   CREATE INDEX delegations_parent ON delegations (parent_session);`,
  // The terminal a delegation token was given to, by the token's SHA-256 and never the token, so
  // a session the persistent runtime kept running through a restart still reaches its work. A
  // token goes when its session ends, and at startup unless its session still runs.
  `CREATE TABLE delegation_tokens (
     token_hash TEXT PRIMARY KEY,
     workspace_id TEXT NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
     session_id TEXT NOT NULL,
     succeeds TEXT,
     created_at INTEGER NOT NULL
   );`,
];

/** The schema this version writes. */
export const schemaVersion = migrations.length;

/**
 * Opens the runtime's durable state, migrating it forward. Refuses state
 * written by a newer version and never resets damaged data: the error
 * surfaces and the file stays as it was. Before migrating existing state,
 * a copy is kept next to it.
 */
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
      // An earlier, interrupted attempt may have kept the copy already.
      if (existed && version > 0 && !existsSync(backup)) db.prepare('VACUUM INTO ?').run(backup);
      for (const [index, migration] of migrations.entries()) {
        if (index < version) continue;
        // IMMEDIATE takes the write lock up front. Another process opening the
        // same file may have applied this step while this one waited for it.
        db.exec('BEGIN IMMEDIATE');
        try {
          if (userVersion(db) <= index) {
            db.exec(migration);
            db.exec(`PRAGMA user_version = ${index + 1}`);
          }
          db.exec('COMMIT');
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
      }
    }
    db.exec('PRAGMA journal_mode = WAL');
    // Per connection: SQLite leaves foreign keys unenforced by default.
    db.exec('PRAGMA foreign_keys = ON');
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

/** Runs `change` so that all of it is stored or none of it is. */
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
