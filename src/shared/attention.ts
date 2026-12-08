/**
 * What needs the developer, and what a session is doing, from the facts the
 * runtime publishes.
 */

import type {
  BlockedKind,
  ProgramRecord,
  ReportSource,
  TerminalSessionId,
  TerminalSessionInfo,
} from './terminal';
import type { EnvironmentState, ProcessExit, WorkspaceId } from './workspace';
import { agentName } from './agents';

export type NeedLevel = 'blocked' | 'ready' | 'claim';

export type NeedKind =
  | 'approve'
  | 'answer'
  | 'sign-in'
  | 'input'
  | 'result'
  | 'error'
  | 'stopped'
  | 'server'
  | 'setup'
  | 'claim';

export const needKinds: Record<
  NeedKind,
  { level: NeedLevel; source: 'observed' | 'reported'; word: string }
> = {
  approve: { level: 'blocked', source: 'reported', word: 'approve' },
  answer: { level: 'blocked', source: 'reported', word: 'answer' },
  'sign-in': { level: 'blocked', source: 'reported', word: 'sign in' },
  input: { level: 'blocked', source: 'reported', word: 'input' },
  result: { level: 'ready', source: 'reported', word: 'result' },
  error: { level: 'ready', source: 'reported', word: 'error' },
  stopped: { level: 'ready', source: 'observed', word: 'stopped' },
  server: { level: 'ready', source: 'observed', word: 'server' },
  setup: { level: 'ready', source: 'observed', word: 'setup' },
  claim: { level: 'claim', source: 'reported', word: 'claim' },
};

export interface Need {
  readonly kind: NeedKind;
  readonly fact: string;
  readonly sessionId?: TerminalSessionId;
  /** When it arose, in epoch ms. */
  readonly since: number;
  /**
   * Names this request and no later one: when a report changes the record's
   * state, kind or words, the request it raises gets another key.
   */
  readonly key: string;
}

export type Activity =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'working';
      readonly who: string;
      readonly source: ReportSource;
      readonly progress?: number;
    }
  | {
      readonly kind: 'quiet';
      readonly who: string;
      readonly source: ReportSource;
      readonly since: number;
    }
  | { readonly kind: 'waiting'; readonly who: string };

/** Only the agent's records raise a need. The same states from anything else are claims. */
export function sessionNeeds(session: TerminalSessionInfo): Need[] {
  const needs: Need[] = [];
  for (const record of session.programs) {
    const need = record.source === 'agent' ? agentNeed(record) : claimNeed(record);
    if (!need) continue;
    const key = `${session.id}/record/${record.source}/${record.id}/${record.since}`;
    needs.push({ ...need, sessionId: session.id, since: record.since, key });
  }
  if (session.endedDuring !== undefined) {
    const fact =
      session.endedDuring === 'working'
        ? 'ended mid-turn, no report'
        : 'ended while it waited, no report';
    const since = session.endedAt ?? session.createdAt;
    needs.push({
      kind: 'stopped',
      fact,
      sessionId: session.id,
      since,
      key: `${session.id}/ended/${since}`,
    });
  }
  if (session.status.kind === 'past' && session.status.lastSeen !== undefined) {
    const fact =
      session.status.lastSeen === 'working'
        ? 'was mid-turn when Disnodo ended'
        : 'was waiting when Disnodo ended';
    needs.push({
      kind: 'stopped',
      fact,
      sessionId: session.id,
      since: session.createdAt,
      key: `${session.id}/last-seen`,
    });
  }
  return needs;
}

export function environmentNeeds(workspaceId: WorkspaceId, environment: EnvironmentState): Need[] {
  const need = (kind: NeedKind, fact: string, since: number): Need[] => [
    { kind, fact, since, key: `${workspaceId}/environment/${environment.phase}/${since}` },
  ];
  switch (environment.phase) {
    case 'exited':
      return exitedCleanly(environment.exit)
        ? []
        : need('server', exitText(environment.exit), environment.since);
    case 'port-conflict':
      return need('server', 'ports in use', environment.since);
    case 'ports-still-bound':
      return need('server', 'ports held', environment.since);
    case 'setup-failed':
      return need(
        'setup',
        environment.exit === null ? 'failed' : `failed, ${exitText(environment.exit)}`,
        environment.since,
      );
    case 'idle':
    case 'setting-up':
    case 'running':
    case 'stopping':
      return [];
  }
}

export function sessionActivity(session: TerminalSessionInfo): Activity {
  // Nothing runs in a terminal whose process has exited or is gone, whatever its records say.
  if (session.status.kind !== 'running') return { kind: 'none' };
  const working = session.programs.filter((record) => record.state === 'working');
  const record = working.find((candidate) => candidate.source === 'agent') ?? working.at(-1);
  if (record !== undefined) {
    const reported = { who: whoReported(session, record), source: record.source };
    if (session.quietSince !== undefined) {
      return { kind: 'quiet', ...reported, since: session.quietSince };
    }
    return {
      kind: 'working',
      ...reported,
      ...(record.progress !== undefined && { progress: record.progress }),
    };
  }
  const blocked = session.programs.find(
    (candidate) => candidate.source === 'agent' && candidate.state === 'blocked',
  );
  return blocked === undefined
    ? { kind: 'none' }
    : { kind: 'waiting', who: whoReported(session, blocked) };
}

const needOrder: Record<NeedKind, number> = {
  approve: 0,
  answer: 1,
  'sign-in': 2,
  input: 3,
  stopped: 4,
  server: 5,
  setup: 6,
  error: 7,
  result: 8,
  claim: 9,
};

export function sortNeeds(needs: readonly Need[]): Need[] {
  return [...needs].sort((a, b) => needOrder[a.kind] - needOrder[b.kind]);
}

export function exitText(exit: ProcessExit): string {
  return exit.signal === null ? `exit ${exit.code ?? '?'}` : `signal ${exit.signal}`;
}

export function exitedCleanly(exit: ProcessExit): boolean {
  return exit.code === 0 && exit.signal === null;
}

type Words = Pick<Need, 'kind' | 'fact'>;

const blockedNeeds: Record<BlockedKind | 'none', { kind: NeedKind; text: string }> = {
  permission: { kind: 'approve', text: 'needs approval' },
  question: { kind: 'answer', text: 'has a question' },
  auth: { kind: 'sign-in', text: 'needs sign-in' },
  none: { kind: 'input', text: 'needs input' },
};

function agentNeed(record: ProgramRecord): Words | undefined {
  const said = firstText(record.message, record.title);
  switch (record.state) {
    case 'blocked': {
      const { kind, text } = blockedNeeds[record.kind ?? 'none'];
      return { kind, fact: said ?? text };
    }
    case 'done':
      return { kind: 'result', fact: said ?? 'turn ended' };
    case 'error':
      return { kind: 'error', fact: said ?? 'reported an error' };
    case 'idle':
    case 'working':
      return undefined;
  }
}

/** Fixed words only, never the program's message or title, since anything could forge them. */
function claimNeed(record: ProgramRecord): Words | undefined {
  let text: string;
  switch (record.state) {
    case 'blocked':
      text = blockedNeeds[record.kind ?? 'none'].text;
      break;
    case 'done':
      text = 'done';
      break;
    case 'error':
      text = 'error';
      break;
    case 'idle':
    case 'working':
      return undefined;
  }
  return { kind: 'claim', fact: `${record.reporter ?? 'a program'} says "${text}"` };
}

/** The first text that says something; a report can carry an empty one. */
function firstText(...texts: readonly (string | undefined)[]): string | undefined {
  return texts.find((text) => text !== undefined && text.trim() !== '');
}

/** The agent by the name Disnodo gave it; anything else by the job Disnodo saw, never by the name it reports. */
function whoReported(session: TerminalSessionInfo, record: ProgramRecord): string {
  if (record.source === 'agent' && session.agent !== undefined) return agentName(session.agent);
  return record.reporter ?? 'a program';
}
