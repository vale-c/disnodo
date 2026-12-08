import { useEffect, useEffectEvent, useRef } from 'react';
import { needKinds, type Need, type NeedKind } from '@shared/attention';
import { agentName } from '@shared/agents';
import type { DesktopNotification } from '@shared/ipc';
import type { NotifySettings } from '@shared/settings';
import type { TerminalSessionInfo } from '@shared/terminal';
import type { WorkspaceId } from '@shared/workspace';
import type { WorkspaceRow } from './workspace-row';

/** News that lands together, such as several agents finishing at once, makes one notification. */
export const coalesceMs = 1_000;

export interface Arrival {
  readonly workspaceId: WorkspaceId;
  readonly workspace: string;
  /** The agent that raised it, by name. */
  readonly who: string;
  readonly need: Need;
}

/** What an agent's session needs, from the needs the sidebar draws. Services stay quiet. */
export function sessionArrivals(
  rows: ReadonlyMap<WorkspaceId, WorkspaceRow>,
  names: ReadonlyMap<WorkspaceId, string>,
  sessions: readonly TerminalSessionInfo[],
): Arrival[] {
  return [...rows].flatMap(([workspaceId, row]) =>
    row.kind === 'usable'
      ? row.needs.flatMap((need) => {
          if (need.sessionId === undefined) return [];
          const session = sessions.find((candidate) => candidate.id === need.sessionId);
          const who = session?.agent === undefined ? 'The agent' : agentName(session.agent);
          return [{ workspaceId, workspace: names.get(workspaceId) ?? 'A workspace', who, need }];
        })
      : [],
  );
}

export function wanted(arrival: Arrival, settings: NotifySettings): boolean {
  return needKinds[arrival.need.kind].level === 'blocked' ? settings.waits : settings.finishes;
}

const verbs: Record<NeedKind, string> = {
  approve: 'waits',
  answer: 'waits',
  'sign-in': 'waits',
  input: 'waits',
  result: 'finished',
  error: 'failed',
  stopped: 'stopped',
  server: 'stopped',
  setup: 'failed',
};

function line({ who, need }: Arrival): string {
  return `${who} ${verbs[need.kind]}: ${need.fact}`;
}

/** One notification for news that arrived together; the most urgent decides where a click goes. */
export function notificationOf(arrivals: readonly Arrival[]): DesktopNotification | undefined {
  const first =
    arrivals.find((arrival) => needKinds[arrival.need.kind].level === 'blocked') ?? arrivals[0];
  if (!first) return undefined;
  const target = { workspaceId: first.workspaceId, sessionId: first.need.sessionId };
  const workspaces = new Set(arrivals.map((arrival) => arrival.workspaceId));
  if (workspaces.size === 1) {
    return { title: first.workspace, body: arrivals.map(line).join('\n'), target };
  }
  return {
    title: `${workspaces.size} workspaces`,
    body: arrivals.map((arrival) => `${arrival.workspace}: ${line(arrival)}`).join('\n'),
    target,
  };
}

/**
 * Tells a developer who is elsewhere when an agent starts to wait or finishes. Only news that
 * arrives while the window runs counts: what was already there when it opened stays quiet. The
 * runtime drops the notification while the window has focus.
 */
export function useDesktopNotifications(
  arrivals: readonly Arrival[] | undefined,
  settings: NotifySettings,
  notify: (notification: DesktopNotification) => void,
): void {
  const known = useRef<Set<string>>(undefined);
  const pending = useRef<Arrival[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const flush = useEffectEvent(() => {
    timer.current = undefined;
    const notification = notificationOf(pending.current);
    pending.current = [];
    if (notification) notify(notification);
  });

  useEffect(() => {
    if (arrivals === undefined) return;
    if (known.current === undefined) {
      known.current = new Set(arrivals.map(({ need }) => need.key));
      return;
    }
    const seenBefore = known.current;
    const fresh = arrivals.filter(({ need }) => !seenBefore.has(need.key));
    for (const { need } of fresh) seenBefore.add(need.key);
    const news = fresh.filter((arrival) => wanted(arrival, settings));
    if (news.length === 0) return;
    pending.current.push(...news);
    timer.current ??= setTimeout(flush, coalesceMs);
  });

  useEffect(
    () => () => {
      clearTimeout(timer.current);
    },
    [],
  );
}
