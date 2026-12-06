import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import type { ProjectId, WorkspaceId } from '@shared/workspace';

export interface ProjectRecord {
  readonly id: ProjectId;
  /** Real path of the repository's main worktree. */
  readonly root: string;
  readonly name: string;
  readonly createdAt: number;
}

export interface WorkspaceRecord {
  readonly id: WorkspaceId;
  readonly projectId: ProjectId;
  readonly name: string;
  readonly branch: string;
  /** Real path of the workspace's worktree. */
  readonly path: string;
  readonly baseCommit: string;
  readonly createdAt: number;
  readonly archivedAt: number | null;
  readonly setupFingerprint: string | null;
}

type Row = Record<string, SQLOutputValue>;

/** SQLite's extended result code for a UNIQUE constraint failure. */
const sqliteConstraintUnique = 2067;

/** Durable projects and workspaces. Rows are parsed here; callers get typed records. */
export class Catalog {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  projects(): ProjectRecord[] {
    return this.#db.prepare('SELECT * FROM projects ORDER BY created_at, id').all().map(toProject);
  }

  project(id: ProjectId): ProjectRecord | undefined {
    const row = this.#db.prepare('SELECT * FROM projects WHERE id = ?').get(id);
    return row && toProject(row);
  }

  /** Adds the project, or returns the one already recorded for `root`. */
  addProject(project: ProjectRecord): ProjectRecord {
    this.#db
      .prepare(
        'INSERT INTO projects (id, root, name, created_at) VALUES (?, ?, ?, ?) ON CONFLICT (root) DO NOTHING',
      )
      .run(project.id, project.root, project.name, project.createdAt);
    const row = this.#db.prepare('SELECT * FROM projects WHERE root = ?').get(project.root);
    if (!row) throw new Error(`Project ${project.root} was not recorded`);
    return toProject(row);
  }

  workspaces(): WorkspaceRecord[] {
    return this.#db
      .prepare('SELECT * FROM workspaces ORDER BY created_at, id')
      .all()
      .map(toWorkspace);
  }

  workspace(id: WorkspaceId): WorkspaceRecord | undefined {
    const row = this.#db.prepare('SELECT * FROM workspaces WHERE id = ?').get(id);
    return row && toWorkspace(row);
  }

  /** Inserts the record, or returns false when its name, branch or path is taken. */
  insertWorkspace(workspace: WorkspaceRecord): boolean {
    try {
      this.#db
        .prepare(
          `INSERT INTO workspaces
           (id, project_id, name, branch, path, base_commit, created_at, archived_at, setup_fingerprint)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          workspace.id,
          workspace.projectId,
          workspace.name,
          workspace.branch,
          workspace.path,
          workspace.baseCommit,
          workspace.createdAt,
          workspace.archivedAt,
          workspace.setupFingerprint,
        );
    } catch (error) {
      if ((error as { errcode?: unknown }).errcode === sqliteConstraintUnique) return false;
      throw error;
    }
    return true;
  }

  /** Forgets the record; nothing on disk changes. */
  deleteWorkspace(id: WorkspaceId): void {
    this.#db.prepare('DELETE FROM workspaces WHERE id = ?').run(id);
  }

  setArchived(id: WorkspaceId, archivedAt: number | null): void {
    this.#db.prepare('UPDATE workspaces SET archived_at = ? WHERE id = ?').run(archivedAt, id);
  }

  setSetupFingerprint(id: WorkspaceId, fingerprint: string | null): void {
    this.#db
      .prepare('UPDATE workspaces SET setup_fingerprint = ? WHERE id = ?')
      .run(fingerprint, id);
  }
}

function toProject(row: Row): ProjectRecord {
  return {
    id: text(row, 'id') as ProjectId,
    root: text(row, 'root'),
    name: text(row, 'name'),
    createdAt: integer(row, 'created_at'),
  };
}

function toWorkspace(row: Row): WorkspaceRecord {
  return {
    id: text(row, 'id') as WorkspaceId,
    projectId: text(row, 'project_id') as ProjectId,
    name: text(row, 'name'),
    branch: text(row, 'branch'),
    path: text(row, 'path'),
    baseCommit: text(row, 'base_commit'),
    createdAt: integer(row, 'created_at'),
    archivedAt: row['archived_at'] === null ? null : integer(row, 'archived_at'),
    setupFingerprint: row['setup_fingerprint'] === null ? null : text(row, 'setup_fingerprint'),
  };
}

function text(row: Row, column: string): string {
  const value = row[column];
  if (typeof value !== 'string') throw new Error(`Column ${column} is not text`);
  return value;
}

function integer(row: Row, column: string): number {
  const value = row[column];
  if (typeof value !== 'number' && typeof value !== 'bigint') {
    throw new Error(`Column ${column} is not an integer`);
  }
  return Number(value);
}
