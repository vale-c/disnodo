import { useEffect, useEffectEvent, useRef } from 'react';
import { needKinds, type Need, type NeedKind } from '@shared/attention';
import { agentName } from '@shared/agents';
import type { DesktopNotification } from '@shared/ipc';
import type { NotifySettings } from '@shared/settings';
import type { TerminalSessionInfo } from '@shared/terminal';
import type { WorkspaceId } from '@shared/workspace';
import { playCompletionSound } from '../settings/completion-sound';
import type { WorkspaceRow } from './workspace-row';

export const coalesceMs = 1_000;

export interface Arrival {
  readonly workspaceId: WorkspaceId;
  readonly workspace: string;
  readonly who: string;
  readonly need: Need;
  readonly live: boolean;
}

/** Session needs only: services stay quiet. */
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
          const live = session !== undefined && session.status.kind !== 'past';
          return [{ workspaceId, workspace: names.get(workspaceId) ?? 'A task', who, need, live }];
        })
      : [],
  );
}

export function wanted(
  arrival: Arrival,
  settings: Pick<NotifySettings, 'waits' | 'finishes'>,
): boolean {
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
    title: `${workspaces.size} tasks`,
    body: arrivals.map((arrival) => `${arrival.workspace}: ${line(arrival)}`).join('\n'),
    target,
  };
}

function unheardResult({ live, need }: Arrival, seen: ReadonlySet<string>): boolean {
  return live && need.kind === 'result' && !seen.has(need.key);
}

/** Needs present at start are not news. Sound and desktop notifications share the same batch. */
export function useAgentNotifications(
  arrivals: readonly Arrival[] | undefined,
  settings: NotifySettings,
  seen: ReadonlySet<string>,
): void {
  const known = useRef<Set<string>>(undefined);
  const pending = useRef<{ arrival: Arrival; desktop: boolean }[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const flush = useEffectEvent(() => {
    timer.current = undefined;
    const batch = pending.current;
    pending.current = [];
    const notification = notificationOf(
      batch.filter(({ desktop }) => desktop).map(({ arrival }) => arrival),
    );
    const completed = arrivals?.some(
      (arrival) =>
        unheardResult(arrival, seen) &&
        batch.some(({ arrival: { need } }) => need.key === arrival.need.key),
    );
    if (completed && settings.completionSound !== 'off') {
      void playCompletionSound(settings.completionSound).then((played) => {
        if (notification) window.disnodo.notify({ ...notification, silent: played });
      });
    } else if (notification) window.disnodo.notify(notification);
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
    for (const arrival of fresh) {
      const desktop = wanted(arrival, settings);
      if (desktop || (settings.completionSound !== 'off' && unheardResult(arrival, seen))) {
        pending.current.push({ arrival, desktop });
      }
    }
    if (pending.current.length > 0) timer.current ??= setTimeout(flush, coalesceMs);
  });

  useEffect(
    () => () => {
      clearTimeout(timer.current);
    },
    [],
  );
}
