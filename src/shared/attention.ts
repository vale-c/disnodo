/**
 * What needs the developer, and what a session is doing, from the facts the
 * runtime publishes. Pure, so the sidebar reads it now and a ledger of
 * requests can call the same function later.
 */

import type {
  BlockedKind,
  ProgramRecord,
  TerminalSessionId,
  TerminalSessionInfo,
} from './terminal';
import { agentNames, type EnvironmentState, type ProcessExit } from './workspace';

/** Blocked: an agent Disnodo started waits. Ready: something to look at. Claim: a report nothing confirms. */
export type NeedLevel = 'blocked' | 'ready' | 'claim';

export type NeedKind =
  /** An agent Disnodo started waits for the user. */
  | 'approve'
  | 'answer'
  | 'sign-in'
  | 'input'
  /** Reported by the agent, or observed by Disnodo. */
  | 'result'
  | 'error'
  | 'stopped'
  | 'server'
  | 'setup'
  /** A report that anything able to write to the terminal could have made. */
  | 'claim';

/** The level, where the fact came from, and the word printed, all follow from the kind. */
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
  /** What happened, in a few words. */
  readonly fact: string;
  /** The session to open, when one raised it. */
  readonly sessionId?: TerminalSessionId;
}

export type Activity =
  | { readonly kind: 'none' }
  | { readonly kind: 'working'; readonly who: string; readonly progress?: number }
  /** Says working, and has printed nothing since `since`. */
  | { readonly kind: 'quiet'; readonly who: string; readonly since: number }
  /** Blocked on the user. */
  | { readonly kind: 'waiting'; readonly who: string };

/**
 * Only the agent's records raise approve, answer, sign-in, input, result and
 * error. A `blocked`, `done` or `error` record from anything else is a claim,
 * which never reaches the blocked level. `working` and `idle` raise nothing.
 */
export function sessionNeeds(session: TerminalSessionInfo): Need[] {
  const needs: Need[] = [];
  for (const record of session.programs) {
    const need = record.source === 'agent' ? agentNeed(record) : claimNeed(record);
    if (need) needs.push({ ...need, sessionId: session.id });
  }
  if (session.endedDuring !== undefined) {
    const fact =
      session.endedDuring === 'working'
        ? 'ended mid-turn, no report'
        : 'ended while it waited, no report';
    needs.push({ kind: 'stopped', fact, sessionId: session.id });
  }
  return needs;
}

/** A failed service or setup, and ports that block the service. A clean exit and a user's stop raise nothing. */
export function environmentNeeds(environment: EnvironmentState): Need[] {
  switch (environment.phase) {
    case 'exited':
      return exitedCleanly(environment.exit)
        ? []
        : [{ kind: 'server', fact: exitText(environment.exit) }];
    case 'port-conflict':
      return [{ kind: 'server', fact: 'ports in use' }];
    case 'ports-still-bound':
      return [{ kind: 'server', fact: 'ports held' }];
    case 'setup-failed':
      return [
        {
          kind: 'setup',
          fact: environment.exit === null ? 'failed' : `failed, ${exitText(environment.exit)}`,
        },
      ];
    case 'idle':
    case 'setting-up':
    case 'running':
    case 'stopping':
      return [];
  }
}

/** Quiet, else working, else waiting on the user, else none. */
export function sessionActivity(session: TerminalSessionInfo): Activity {
  const working = session.programs.filter((record) => record.state === 'working');
  // The agent's record speaks for the session; otherwise the one updated last.
  const record = working.find((candidate) => candidate.source === 'agent') ?? working.at(-1);
  if (record !== undefined) {
    const who = whoReported(session, record);
    if (session.quietSince !== undefined) return { kind: 'quiet', who, since: session.quietSince };
    return {
      kind: 'working',
      who,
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

/** Blocked, then ready, then claim, in a fixed order of kinds; equal kinds keep their order. */
export function sortNeeds(needs: readonly Need[]): Need[] {
  return [...needs].sort((a, b) => needOrder[a.kind] - needOrder[b.kind]);
}

/** The `app` of a record, inherited from its nearest ancestor of the same source that names one. */
export function programApp(
  records: readonly ProgramRecord[],
  record: ProgramRecord,
): string | undefined {
  const byId = new Map(
    records.filter((other) => other.source === record.source).map((other) => [other.id, other]),
  );
  for (let id: string | undefined = record.id; id !== undefined; id = parentId(id)) {
    const app = byId.get(id)?.app;
    if (app !== undefined) return app;
  }
  return undefined;
}

/** "exit 1" or "signal SIGKILL". */
export function exitText(exit: ProcessExit): string {
  return exit.signal === null ? `exit ${exit.code ?? '?'}` : `signal ${exit.signal}`;
}

/** Code 0 and no signal. */
export function exitedCleanly(exit: ProcessExit): boolean {
  return exit.code === 0 && exit.signal === null;
}

const blockedNeeds: Record<BlockedKind | 'none', { kind: NeedKind; text: string }> = {
  permission: { kind: 'approve', text: 'needs approval' },
  question: { kind: 'answer', text: 'has a question' },
  auth: { kind: 'sign-in', text: 'needs sign-in' },
  none: { kind: 'input', text: 'needs input' },
};

function agentNeed(record: ProgramRecord): Need | undefined {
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

/**
 * What a program claimed, in fixed words: never its own message or title,
 * which anything could forge. Who said it comes first, so a narrow row cuts
 * the claim before it cuts its author.
 */
function claimNeed(record: ProgramRecord): Need | undefined {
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

function whoReported(session: TerminalSessionInfo, record: ProgramRecord): string {
  if (record.source === 'agent' && session.agent !== undefined) return agentNames[session.agent];
  return programApp(session.programs, record) ?? record.reporter ?? 'a program';
}

function parentId(id: string): string | undefined {
  if (id === '') return undefined;
  const slash = id.lastIndexOf('/');
  return slash < 0 ? '' : id.slice(0, slash);
}
