import { useEffect, useRef, useState } from 'react';
import { followUpGate, type FollowUpGate } from '@shared/follow-up';
import type { TerminalSessionId, TerminalSessionInfo } from '@shared/terminal';
import type { WorkspaceId } from '@shared/workspace';
import type { FollowUp } from './FollowUpBar';

type PerSession<T> = Readonly<Partial<Record<TerminalSessionId, T>>>;

/** How many messages each workspace's history keeps. */
const historyLimit = 50;

/**
 * What Disnodo itself sent to each workspace's agents, oldest first, for Up to recall. Kept for
 * the window's life; what the developer types into an agent's own prompt is the agent's.
 */
export function useSentHistory() {
  const [sent, setSent] = useState<Readonly<Partial<Record<WorkspaceId, readonly string[]>>>>({});
  const remember = (workspaceId: WorkspaceId, text: string) => {
    setSent((now) => {
      const earlier = (now[workspaceId] ?? []).filter((kept) => kept !== text);
      return { ...now, [workspaceId]: [...earlier, text].slice(-historyLimit) };
    });
  };
  const history = (workspaceId: WorkspaceId | undefined): readonly string[] =>
    (workspaceId === undefined ? undefined : sent[workspaceId]) ?? [];
  return { history, remember };
}

/**
 * Messages queued for each agent session, and their delivery: the first goes in once the agent
 * says it waits for a prompt, one per turn. The main process checks again before typing, so an
 * agent that ended or waits on the developer gets nothing; what it refuses stays queued with why.
 */
export function useFollowUps(
  sessions: readonly TerminalSessionInfo[],
  sent: (session: TerminalSessionInfo, text: string) => void,
) {
  const api = window.disnodo.terminal;
  const [queues, setQueues] = useState<PerSession<readonly FollowUp[]>>({});
  const [drafts, setDrafts] = useState<PerSession<string>>({});
  const [composing, setComposing] = useState<PerSession<true>>({});
  const [editing, setEditing] = useState<string>();
  /** The turn each session's last follow-up went at; the next waits for a later report. */
  const [turns, setTurns] = useState<PerSession<number>>({});
  /** Why the main process held one back, while no turn has passed since. */
  const [refusals, setRefusals] = useState<PerSession<{ turn: number; reason: string }>>({});
  /** Sessions with a follow-up on its way, so a re-render cannot send it twice. */
  const sending = useRef(new Set<TerminalSessionId>());
  const latestSent = useRef(sent);
  useEffect(() => {
    latestSent.current = sent;
  });

  const gate = (session: TerminalSessionInfo): FollowUpGate => {
    const refusal = refusals[session.id];
    if (refusal && refusal.turn === turns[session.id])
      return { kind: 'held', reason: refusal.reason };
    return followUpGate(session, turns[session.id]);
  };

  useEffect(() => {
    for (const session of sessions) {
      const next = queues[session.id]?.[0];
      if (!next || next.id === editing || sending.current.has(session.id)) continue;
      const after = turns[session.id];
      const open = followUpGate(session, after);
      if (open.kind !== 'ready') continue;
      sending.current.add(session.id);
      void api.followUp(session.id, next.text, after ?? null).then((result) => {
        sending.current.delete(session.id);
        setTurns((now) => ({ ...now, [session.id]: result.ok ? result.value : open.turn }));
        if (!result.ok) {
          setRefusals((now) => ({
            ...now,
            [session.id]: { turn: open.turn, reason: result.error },
          }));
          return;
        }
        setRefusals((now) => ({ ...now, [session.id]: undefined }));
        setQueues((now) => ({
          ...now,
          [session.id]: (now[session.id] ?? []).filter(({ id }) => id !== next.id),
        }));
        latestSent.current(session, next.text);
      });
    }
  }, [api, sessions, queues, turns, editing]);

  const change = (id: TerminalSessionId, edit: (queue: readonly FollowUp[]) => FollowUp[]) => {
    setQueues((now) => ({ ...now, [id]: edit(now[id] ?? []) }));
  };

  return {
    gate,
    editing,
    setEditing,
    queue: (id: TerminalSessionId): readonly FollowUp[] => queues[id] ?? [],
    draft: (id: TerminalSessionId): string => drafts[id] ?? '',
    setDraft: (id: TerminalSessionId, text: string) => {
      setDrafts((now) => ({ ...now, [id]: text }));
    },
    composing: (id: TerminalSessionId): boolean => composing[id] === true,
    compose: (id: TerminalSessionId, open: boolean) => {
      setComposing((now) => ({ ...now, [id]: open || undefined }));
    },
    /** Queues the session's draft and empties the field. */
    add: (id: TerminalSessionId, text: string) => {
      change(id, (queue) => [...queue, { id: crypto.randomUUID(), text }]);
      setDrafts((now) => ({ ...now, [id]: '' }));
    },
    replace: (id: TerminalSessionId, item: string, text: string) => {
      change(id, (queue) =>
        queue.map((queued) => (queued.id === item ? { ...queued, text } : queued)),
      );
    },
    remove: (id: TerminalSessionId, item: string) => {
      change(id, (queue) => queue.filter((queued) => queued.id !== item));
    },
  };
}
