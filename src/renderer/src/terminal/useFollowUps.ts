import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { followUpGate, type FollowUpGate } from '@shared/follow-up';
import type { TerminalSessionId, TerminalSessionInfo } from '@shared/terminal';
import type { WorkspaceId } from '@shared/workspace';
import type { FollowUp } from './FollowUpBar';

type PerSession<T> = Readonly<Partial<Record<TerminalSessionId, T>>>;

const historyLimit = 50;

/** What Disnodo sent to each workspace's agents, oldest first, for Up to recall. */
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

/** Queued messages go in one per turn once the agent waits for a prompt; what main refuses stays queued with why. */
export function useFollowUps(
  sessions: readonly TerminalSessionInfo[],
  sent: (session: TerminalSessionInfo, text: string) => void,
) {
  const api = window.disnodo.terminal;
  const [queues, setQueues] = useState<PerSession<readonly FollowUp[]>>({});
  const [drafts, setDrafts] = useState<PerSession<string>>({});
  const [composing, setComposing] = useState<PerSession<true>>({});
  const [editing, setEditing] = useState<string>();
  const [turns, setTurns] = useState<PerSession<number>>({});
  const [refusals, setRefusals] = useState<PerSession<{ turn: number; reason: string }>>({});
  // A re-render must not send one twice.
  const sending = useRef(new Set<TerminalSessionId>());
  const onSent = useEffectEvent(sent);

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
        onSent(session, next.text);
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
    /** A reopened agent is sent nothing by itself: what waited for its last process goes back to the draft. */
    unqueue: (id: TerminalSessionId) => {
      const waiting = (queues[id] ?? []).map(({ text }) => text);
      if (waiting.length === 0) return;
      setDrafts((now) => ({ ...now, [id]: [now[id], ...waiting].filter(Boolean).join('\n\n') }));
      setQueues((now) => ({ ...now, [id]: [] }));
      setComposing((now) => ({ ...now, [id]: true }));
    },
  };
}
