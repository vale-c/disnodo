import type { TerminalSessionInfo } from './terminal';
import { agentName } from './agents';

export type FollowUpGate =
  | { readonly kind: 'ready'; readonly turn: number }
  | { readonly kind: 'held'; readonly reason: string };

/** Ready only on the agent's own report, newer than `after`, that it waits. Silence holds it. */
export function followUpGate(session: TerminalSessionInfo, after?: number): FollowUpGate {
  if (session.agent === undefined) return held('This is a shell, so nothing is sent to it.');
  const who = agentName(session.agent);
  if (session.status.kind !== 'running' || session.endedDuring !== undefined) {
    return held(`${who} has ended, so nothing is sent.`);
  }
  const records = session.programs.filter((record) => record.source === 'agent');
  if (records.length === 0) return held(`Held until ${who} reports that it is ready.`);
  if (records.some((record) => record.state === 'blocked')) {
    return held(`Held while ${who} waits on you.`);
  }
  if (records.some((record) => record.state === 'working')) {
    return held(`Sends when ${who} finishes its turn.`);
  }
  const turn = Math.max(...records.map((record) => record.since));
  if (after !== undefined && turn <= after) return held(`Sends when ${who} finishes its turn.`);
  return { kind: 'ready', turn };
}

function held(reason: string): FollowUpGate {
  return { kind: 'held', reason };
}
