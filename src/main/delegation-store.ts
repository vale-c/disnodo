import type { DatabaseSync } from 'node:sqlite';
import type { TerminalSessionId } from '@shared/terminal';
import type { WorkspaceId } from '@shared/workspace';
import { inTransaction } from '../core/storage/database';

/** Work one agent session handed to another, as it outlives the app. */
export interface DelegationLink {
  /** The record of the session that delegated: the only one that reaches the work. */
  readonly parentSession: TerminalSessionId;
  readonly parentWorkspaceId: WorkspaceId;
  /** The delegate's own workspace, made for this work. */
  readonly workspaceId: WorkspaceId;
  readonly delegateSession: TerminalSessionId;
  /** When the delegate was last given something to do. */
  readonly askedAt: number;
}

export interface DelegationStore {
  /** Every link, oldest first. */
  all(): DelegationLink[];
  add(link: DelegationLink): void;
  asked(workspaceId: WorkspaceId, at: number): void;
  /** `next` takes `past`'s place, as the delegating session and as a delegate. */
  succeed(past: TerminalSessionId, next: TerminalSessionId): void;
  /** Drops the work `parentSession` delegated. */
  forget(parentSession: TerminalSessionId): void;
}

/** Links in the app's database. A workspace's deletion drops the links it is part of. */
export class KeptDelegations implements DelegationStore {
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

  succeed(past: TerminalSessionId, next: TerminalSessionId): void {
    inTransaction(this.#db, () => {
      this.#db
        .prepare('UPDATE delegations SET parent_session = ? WHERE parent_session = ?')
        .run(next, past);
      this.#db
        .prepare('UPDATE delegations SET delegate_session = ? WHERE delegate_session = ?')
        .run(next, past);
    });
  }

  forget(parentSession: TerminalSessionId): void {
    this.#db.prepare('DELETE FROM delegations WHERE parent_session = ?').run(parentSession);
  }
}
