import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import type { ProjectId, WorkspaceId } from '@shared/workspace';
import { inTransaction } from '../storage/database';

export interface ProjectRecord {
  readonly id: ProjectId;
  readonly root: string;
  readonly name: string;
  readonly createdAt: number;
}

interface Worktree {
  projectId: ProjectId;
  branch: string;
  baseCommit: string;
}

interface Standalone {
  projectId: null;
  branch: null;
  baseCommit: null;
}

export type WorkspaceRecord = Readonly<Worktree | Standalone> & {
  readonly id: WorkspaceId;
  readonly name: string;
  readonly path: string;
  readonly createdAt: number;
  readonly archivedAt: number | null;
  readonly setupFingerprint: string | null;
  /** False while the name is one Disnodo made up. */
  readonly named: boolean;
};

type Row = Record<string, SQLOutputValue>;

const sqliteConstraintUnique = 2067;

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

  /** Returns the one already recorded for `root`, if any. */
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

  deleteProject(id: ProjectId): void {
    this.#db.prepare('DELETE FROM projects WHERE id = ?').run(id);
  }

  workspaces(): WorkspaceRecord[] {
    return this.#db.prepare(`SELECT * FROM workspaces ORDER BY ${inOrder}`).all().map(toWorkspace);
  }

  workspace(id: WorkspaceId): WorkspaceRecord | undefined {
    const row = this.#db.prepare('SELECT * FROM workspaces WHERE id = ?').get(id);
    return row && toWorkspace(row);
  }

  /** False when its name, branch or path is taken. */
  insertWorkspace(workspace: WorkspaceRecord): boolean {
    return unlessTaken(() => {
      this.#db
        .prepare(
          `INSERT INTO workspaces
           (id, project_id, name, branch, path, base_commit, created_at, archived_at, setup_fingerprint, named, position)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
           (SELECT COALESCE(MAX(position) + 1, 0) FROM workspaces WHERE project_id IS ?))`,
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
          workspace.named ? 1 : 0,
          workspace.projectId,
        );
    });
  }

  promoteWorkspace(workspace: WorkspaceRecord): boolean {
    let updated = false;
    const available = unlessTaken(() => {
      updated =
        this.#db
          .prepare(
            `UPDATE workspaces SET project_id = ?, branch = ?, path = ?, base_commit = ?,
            position = (SELECT COALESCE(MAX(position) + 1, 0) FROM workspaces WHERE project_id = ?)
          WHERE id = ? AND project_id IS NULL AND archived_at IS NULL AND name = ?`,
          )
          .run(
            workspace.projectId,
            workspace.branch,
            workspace.path,
            workspace.baseCommit,
            workspace.projectId,
            workspace.id,
            workspace.name,
          ).changes === 1;
    });
    return available && updated;
  }

  /** The name counts as chosen from then on. */
  renameWorkspace(id: WorkspaceId, name: string): boolean {
    return unlessTaken(() => {
      this.#db.prepare('UPDATE workspaces SET name = ?, named = 1 WHERE id = ?').run(name, id);
    });
  }

  /** Only a name Disnodo made up changes; false when nothing did. */
  retitleWorkspace(id: WorkspaceId, name: string): boolean {
    let changed = false;
    unlessTaken(() => {
      changed =
        Number(
          this.#db
            .prepare('UPDATE workspaces SET name = ? WHERE id = ? AND named = 0')
            .run(name, id).changes,
        ) > 0;
    });
    return changed;
  }

  /** False when no unarchived workspace lies that way. */
  moveWorkspace(id: WorkspaceId, towards: 'start' | 'end'): boolean {
    return inTransaction(this.#db, () => {
      const moved = this.workspace(id);
      if (!moved) return false;
      const order = this.#db
        .prepare(`SELECT id, archived_at FROM workspaces WHERE project_id IS ? ORDER BY ${inOrder}`)
        .all(moved.projectId);
      const from = order.findIndex((row) => row['id'] === id);
      const active = (row: Row | undefined) => row?.['archived_at'] === null;
      let to = from;
      do to += towards === 'start' ? -1 : 1;
      while (order[to] && !active(order[to]));
      const [mover, other] = [order[from], order[to]];
      if (!mover || !other) return false;
      order[from] = other;
      order[to] = mover;
      // Every place is rewritten, so equal places come out distinct.
      const place = this.#db.prepare('UPDATE workspaces SET position = ? WHERE id = ?');
      for (const [position, row] of order.entries()) place.run(position, text(row, 'id'));
      return true;
    });
  }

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

const inOrder = 'project_id, position, created_at, id';

function unlessTaken(write: () => void): boolean {
  try {
    write();
  } catch (error) {
    if ((error as { errcode?: unknown }).errcode === sqliteConstraintUnique) return false;
    throw error;
  }
  return true;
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
    ...(row['project_id'] === null
      ? { projectId: null, branch: null, baseCommit: null }
      : {
          projectId: text(row, 'project_id') as ProjectId,
          branch: text(row, 'branch'),
          baseCommit: text(row, 'base_commit'),
        }),
    name: text(row, 'name'),
    path: text(row, 'path'),
    createdAt: integer(row, 'created_at'),
    archivedAt: row['archived_at'] === null ? null : integer(row, 'archived_at'),
    setupFingerprint: row['setup_fingerprint'] === null ? null : text(row, 'setup_fingerprint'),
    named: integer(row, 'named') !== 0,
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
