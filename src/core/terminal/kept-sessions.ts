import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { agentIds, agentProvider, canResume, type AgentId } from '@shared/agents';
import type { TerminalSessionId, TerminalSessionInfo, TerminalStatus } from '@shared/terminal';
import type { WorkspaceId } from '@shared/workspace';
import { finishedRecords, unfinishedAgentState } from './program-status';

/** A session from an earlier run: no process and no screen, only what it left. */
export type PastSessionInfo = TerminalSessionInfo & {
  readonly status: Extract<TerminalStatus, { kind: 'past' }>;
};

/**
 * What the session leaves if the app ends now: its finished records, and what
 * its agent was doing. Undefined when it would leave nothing.
 *
 * An observed `endedDuring` is kept as it is. `status.lastSeen` is only for an
 * agent that is still unfinished, which Disnodo will not have seen end.
 */
export function remainsOf(info: TerminalSessionInfo): PastSessionInfo | undefined {
  const programs = finishedRecords(info.programs);
  const lastSeen = info.endedDuring === undefined ? unfinishedAgentState(info.programs) : undefined;
  if (
    programs.length === 0 &&
    info.endedDuring === undefined &&
    lastSeen === undefined &&
    !canResume(info)
  ) {
    return undefined;
  }
  return {
    id: info.id,
    workspaceId: info.workspaceId,
    title: info.title,
    cwd: info.cwd,
    size: info.size,
    status: lastSeen === undefined ? { kind: 'past' } : { kind: 'past', lastSeen },
    createdAt: info.createdAt,
    ...(info.agent !== undefined && { agent: info.agent }),
    ...(info.resumeId !== undefined && { resumeId: info.resumeId }),
    ...(info.endedDuring !== undefined && { endedDuring: info.endedDuring }),
    ...(info.endedAt !== undefined && { endedAt: info.endedAt }),
    programs,
  };
}

/** The part of what remains that decides whether the stored copy is out of date. */
export function remainsSignature(left: PastSessionInfo): string {
  return JSON.stringify([
    left.programs,
    left.endedDuring,
    left.endedAt,
    left.status.lastSeen,
    left.resumeId,
  ]);
}

export interface KeptSessionStore {
  /** Every session whose record was kept, oldest first. */
  all(): PastSessionInfo[];
  put(session: PastSessionInfo): void;
  delete(id: TerminalSessionId): void;
}

/** Only finished records are kept, so a stored row can never read as working or waiting. */
const programRecord = z.object({
  id: z.string(),
  state: z.enum(['done', 'error']),
  app: z.string().exactOptional(),
  title: z.string().exactOptional(),
  message: z.string().exactOptional(),
  source: z.enum(['agent', 'unverified']),
  reporter: z.string().exactOptional(),
  // Rows written before records were stamped have none; 0 sorts them as the oldest.
  since: z.number().default(0),
});

const keptInfo = z
  .object({
    id: z.string().transform((id) => id as TerminalSessionId),
    workspaceId: z.string().transform((id) => id as WorkspaceId),
    title: z.string(),
    cwd: z.string(),
    size: z.object({ cols: z.number(), rows: z.number() }),
    status: z.object({
      kind: z.literal('past'),
      lastSeen: z.enum(['working', 'blocked']).exactOptional(),
    }),
    createdAt: z.number(),
    agent: z.enum(agentIds).exactOptional(),
    resumeId: z.string().max(200).exactOptional(),
    endedDuring: z.enum(['working', 'blocked']).exactOptional(),
    endedAt: z.number().exactOptional(),
    programs: z.array(programRecord),
  })
  .refine(
    (info) =>
      info.programs.length > 0 ||
      info.endedDuring !== undefined ||
      info.status.lastSeen !== undefined ||
      resumable(info),
    'leaves nothing',
  ) satisfies z.ZodType<PastSessionInfo>;

/** A row that cannot be read is logged and left in the table. */
export class KeptSessions implements KeptSessionStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  all(): PastSessionInfo[] {
    const kept: PastSessionInfo[] = [];
    for (const row of this.#db.prepare('SELECT id, workspace_id, info FROM kept_sessions').all()) {
      const { id, workspace_id: workspaceId, info } = row;
      try {
        if (typeof info !== 'string') throw new Error('info is not text');
        const parsed = keptInfo.parse(JSON.parse(info));
        if (parsed.id !== id || parsed.workspaceId !== workspaceId) {
          throw new Error('info belongs to another session');
        }
        kept.push(parsed);
      } catch (error) {
        console.error(
          `[sessions] kept session ${String(id)} cannot be read and was left as it is`,
          error,
        );
      }
    }
    return kept.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  }

  put(session: PastSessionInfo): void {
    this.#db
      .prepare(
        `INSERT INTO kept_sessions (id, workspace_id, info) VALUES (?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET info = excluded.info`,
      )
      .run(session.id, session.workspaceId, JSON.stringify(session));
  }

  delete(id: TerminalSessionId): void {
    this.#db.prepare('DELETE FROM kept_sessions WHERE id = ?').run(id);
  }
}

/**
 * A resumable agent's session is kept even when it left nothing else. Rows from before a
 * Codex session's id was known have none; they are still read, and offer no Resume.
 */
function resumable(info: { readonly agent?: AgentId | undefined }): boolean {
  return info.agent !== undefined && agentProvider(info.agent).resume !== undefined;
}
