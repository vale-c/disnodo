import type { DatabaseSync } from 'node:sqlite';
import type { TerminalSessionId } from '@shared/terminal';
import type { WorkspaceId } from '@shared/workspace';
import { inTransaction } from '../core/storage/database';

export interface DelegationLink {
  /** Only this session reaches the work. */
  readonly parentSession: TerminalSessionId;
  readonly parentWorkspaceId: WorkspaceId;
  readonly workspaceId: WorkspaceId;
  readonly delegateSession: TerminalSessionId;
  /** When the delegate was last given something to do. */
  readonly askedAt: number;
}

/** The terminal that holds a delegation token. */
export interface Caller {
  readonly workspaceId: WorkspaceId;
  readonly sessionId: TerminalSessionId;
  /** The exact past session this one resumes; it inherits that session's delegated work. */
  succeeds?: TerminalSessionId | undefined;
}

/** Keyed by the token's SHA-256: the token itself is never stored. */
type KeptCaller = Caller & { readonly hash: string };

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

  /** `next` takes `past`'s place, as the delegating session and as a delegate. */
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

  callers(): KeptCaller[] {
    return this.#db
      .prepare('SELECT token_hash, workspace_id, session_id, succeeds FROM delegation_tokens')
      .all()
      .map((row) => ({
        hash: String(row['token_hash']),
        workspaceId: String(row['workspace_id']) as WorkspaceId,
        sessionId: String(row['session_id']) as TerminalSessionId,
        ...(row['succeeds'] !== null && {
          succeeds: String(row['succeeds']) as TerminalSessionId,
        }),
      }));
  }

  issue(caller: KeptCaller): void {
    this.#db
      .prepare(
        `INSERT INTO delegation_tokens (token_hash, workspace_id, session_id, succeeds, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(caller.hash, caller.workspaceId, caller.sessionId, caller.succeeds ?? null, Date.now());
  }

  /** The terminal took the place of the session it resumes. */
  settle(hash: string): void {
    this.#db.prepare('UPDATE delegation_tokens SET succeeds = NULL WHERE token_hash = ?').run(hash);
  }

  revoke(hash: string): void {
    this.#db.prepare('DELETE FROM delegation_tokens WHERE token_hash = ?').run(hash);
  }
}
