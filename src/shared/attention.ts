/**
 * What needs the developer, and what a session is doing, from the facts the
 * runtime publishes.
 */

import type {
  BlockedKind,
  ProgramRecord,
  TerminalSessionId,
  TerminalSessionInfo,
} from './terminal';
import type { EnvironmentState, ProcessExit, WorkspaceId } from './workspace';
import { agentName } from './agents';

export type NeedLevel = 'blocked' | 'ready';

export type NeedKind =
  'approve' | 'answer' | 'sign-in' | 'input' | 'result' | 'error' | 'stopped' | 'server' | 'setup';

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
  | { readonly kind: 'working'; readonly who: string; readonly progress?: number }
  | { readonly kind: 'waiting'; readonly who: string };

/**
 * Only the agent Disnodo started speaks for a session. A report from anything else, such as a
 * program the developer typed, raises nothing and shows nothing, since anything can forge one.
 */
export function sessionNeeds(session: TerminalSessionInfo): Need[] {
  const needs: Need[] = [];
  for (const record of session.programs) {
    if (record.source !== 'agent') continue;
    const need = agentNeed(record);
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
  const agent = session.programs.filter((record) => record.source === 'agent');
  const who = session.agent === undefined ? 'agent' : agentName(session.agent);
  const working = agent.find((record) => record.state === 'working');
  if (working !== undefined) {
    return {
      kind: 'working',
      who,
      ...(working.progress !== undefined && { progress: working.progress }),
    };
  }
  return agent.some((record) => record.state === 'blocked')
    ? { kind: 'waiting', who }
    : { kind: 'none' };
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

/** The first text that says something; a report can carry an empty one. */
function firstText(...texts: readonly (string | undefined)[]): string | undefined {
  return texts.find((text) => text !== undefined && text.trim() !== '');
}
