import { useEffect, useState, useSyncExternalStore } from 'react';
import { needKinds, type Need } from '@shared/attention';
import type { WorkspaceId } from '@shared/workspace';
import type { Place } from './docket';
import type { WorkspaceRow } from './workspace-row';

/**
 * A finished turn, an error or an ended session is news once: looking at its terminal clears it.
 * A blocked request stays until the agent moves on, and a failed service until it runs again.
 */
export function clearsOnView(need: Need): boolean {
  return need.sessionId !== undefined && needKinds[need.kind].level !== 'blocked';
}

export function withoutSeen(row: WorkspaceRow, seen: ReadonlySet<string>): WorkspaceRow {
  if (row.kind !== 'usable') return row;
  const needs = row.needs.filter((need) => !(clearsOnView(need) && seen.has(need.key)));
  return needs.length === row.needs.length ? row : { ...row, needs };
}

/** The needs a developer looking at `here` sees for the first time. */
export function newlySeen(
  rows: ReadonlyMap<WorkspaceId, WorkspaceRow>,
  here: Place | undefined,
  seen: ReadonlySet<string>,
): readonly string[] {
  if (here === undefined) return [];
  const row = rows.get(here.workspaceId);
  if (row?.kind !== 'usable') return [];
  return row.needs
    .filter((need) => clearsOnView(need) && need.sessionId === here.sessionId)
    .map(({ key }) => key)
    .filter((key) => !seen.has(key));
}

export const seenKey = 'disnodo:seen';
/** Enough for every session a developer keeps; the oldest keys go first. */
const keptKeys = 500;

export function parseSeen(stored: string | null): ReadonlySet<string> {
  if (stored === null) return new Set();
  let value: unknown;
  try {
    value = JSON.parse(stored);
  } catch {
    return new Set();
  }
  if (!Array.isArray(value)) return new Set();
  const keys: unknown[] = value;
  return new Set(keys.filter((key): key is string => typeof key === 'string'));
}

function readSeen(): ReadonlySet<string> {
  try {
    return parseSeen(localStorage.getItem(seenKey));
  } catch {
    return new Set();
  }
}

function subscribeToLooking(changed: () => void): () => void {
  window.addEventListener('focus', changed);
  window.addEventListener('blur', changed);
  document.addEventListener('visibilitychange', changed);
  return () => {
    window.removeEventListener('focus', changed);
    window.removeEventListener('blur', changed);
    document.removeEventListener('visibilitychange', changed);
  };
}

/** A window behind another app or minimised shows nothing to anyone. */
function looking(): boolean {
  return document.visibilityState === 'visible' && document.hasFocus();
}

/** The keys of needs the developer has seen. They last across relaunches, for a past session's note. */
export function useSeen(
  rows: ReadonlyMap<WorkspaceId, WorkspaceRow>,
  here: Place | undefined,
): ReadonlySet<string> {
  const [seen, setSeen] = useState(readSeen);
  const isLooking = useSyncExternalStore(subscribeToLooking, looking);

  // State is set while rendering, so a need that arrives on screen never shows in its row.
  const fresh = isLooking ? newlySeen(rows, here, seen) : [];
  let current = seen;
  if (fresh.length > 0) {
    current = new Set([...seen, ...fresh]);
    setSeen(current);
  }

  useEffect(() => {
    try {
      localStorage.setItem(seenKey, JSON.stringify([...seen].slice(-keptKeys)));
    } catch {
      // Without storage, what was seen lasts until the window reloads.
    }
  }, [seen]);

  return current;
}
