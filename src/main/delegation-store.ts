import type { DatabaseSync } from 'node:sqlite';
import type { TerminalSessionId } from '@shared/terminal';
import type { WorkspaceId } from '@shared/workspace';

export interface DelegationLink {
  /** Only this session reaches the work. */
  readonly parentSession: TerminalSessionId;
  readonly parentWorkspaceId: WorkspaceId;
  readonly workspaceId: WorkspaceId;
  readonly delegateSession: TerminalSessionId;
  readonly askedAt: number;
}

export interface Caller {
  readonly workspaceId: WorkspaceId;
  readonly sessionId: TerminalSessionId;
}

/** A workspace's deletion drops the links it is part of. */
export class KeptDelegations {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  all(): DelegationLink[] {
    return this.#db
      .prepare(
        `SELECT parent_session, parent_workspace_id, workspace_id, delegate_session, asked_at
         FROM delegations ORDER BY created_at, rowid`,
      )
      .all()
      .map((row) => ({
        parentSession: String(row['parent_session']) as TerminalSessionId,
        parentWorkspaceId: String(row['parent_workspace_id']) as WorkspaceId,
        workspaceId: String(row['workspace_id']) as WorkspaceId,
        delegateSession: String(row['delegate_session']) as TerminalSessionId,
        askedAt: Number(row['asked_at']),
      }));
  }

  add(link: DelegationLink): void {
    this.#db
      .prepare(
        `INSERT INTO delegations
         (workspace_id, parent_session, parent_workspace_id, delegate_session, asked_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        link.workspaceId,
        link.parentSession,
        link.parentWorkspaceId,
        link.delegateSession,
        link.askedAt,
        Date.now(),
      );
  }

  asked(workspaceId: WorkspaceId, at: number): void {
    this.#db
      .prepare('UPDATE delegations SET asked_at = ? WHERE workspace_id = ?')
      .run(at, workspaceId);
  }

  forget(parentSession: TerminalSessionId): void {
    this.#db.prepare('DELETE FROM delegations WHERE parent_session = ?').run(parentSession);
  }
}
