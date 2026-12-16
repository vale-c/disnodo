import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { AccountId } from '@shared/accounts';
import { agentProvider, canResume, isAgentId } from '@shared/agents';
import type { TerminalSessionId, TerminalSessionInfo, TerminalStatus } from '@shared/terminal';
import type { WorkspaceId } from '@shared/workspace';
import { finishedRecords, unfinishedAgentState } from './program-status';

export type PastSessionInfo = TerminalSessionInfo & {
  readonly status: Extract<TerminalStatus, { kind: 'past' }>;
};

/** `lastSeen` is only for an agent still unfinished, which Disnodo has not seen end. */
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
    ...(info.startedAt !== undefined && { startedAt: info.startedAt }),
    ...(info.name !== undefined && { name: info.name }),
    ...(info.agent !== undefined && { agent: info.agent }),
    ...(info.account !== undefined && { account: info.account }),
    ...(info.resumeId !== undefined && { resumeId: info.resumeId }),
    ...(info.endedDuring !== undefined && { endedDuring: info.endedDuring }),
    ...(info.endedAt !== undefined && { endedAt: info.endedAt }),
    programs,
  };
}

export function remainsSignature(left: PastSessionInfo): string {
  return JSON.stringify([
    left.programs,
    left.endedDuring,
    left.endedAt,
    left.status.lastSeen,
    left.resumeId,
    left.name,
  ]);
}

export interface KeptSessionStore {
  all(): PastSessionInfo[];
  put(session: PastSessionInfo): void;
  delete(id: TerminalSessionId): void;
}

// Only finished records are kept, so a stored row never reads as working or waiting.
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
    startedAt: z.number().exactOptional(),
    name: z.string().exactOptional(),
    agent: z.string().exactOptional(),
    account: z
      .string()
      .max(100)
      .transform((id) => id as AccountId)
      .exactOptional(),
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
      // Older records can consist solely of a conversation reference.
      (info.agent !== undefined &&
        (!isAgentId(info.agent) || agentProvider(info.agent).resume !== undefined)),
    'leaves nothing',
  )
  // Keep the original row on disk. Only supported agents get launch and resume controls.
  .transform(({ agent, ...info }) => ({
    ...info,
    ...(isAgentId(agent) && { agent }),
  })) satisfies z.ZodType<PastSessionInfo>;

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
