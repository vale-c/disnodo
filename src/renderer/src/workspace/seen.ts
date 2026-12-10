import { useMemo, useSyncExternalStore } from 'react';
import { needKinds, type Need } from '@shared/attention';
import type { WorkspaceId } from '@shared/workspace';
import { useStored } from '../useStored';
import type { Place } from './docket';
import type { WorkspaceRow } from './workspace-row';

/** A finished turn, error or ended session is news once; a blocked request or failed service stays. */
export function clearsOnView(need: Need): boolean {
  return need.sessionId !== undefined && needKinds[need.kind].level !== 'blocked';
}

export function withoutSeen(row: WorkspaceRow, seen: ReadonlySet<string>): WorkspaceRow {
  if (row.kind !== 'usable') return row;
  const needs = row.needs.filter((need) => !(clearsOnView(need) && seen.has(need.key)));
  return needs.length === row.needs.length ? row : { ...row, needs };
}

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

const keptKeys = 500;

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

function looking(): boolean {
  return document.visibilityState === 'visible' && document.hasFocus();
}

/** Keys of needs the developer has seen; they last across relaunches. */
export function useSeen(
  rows: ReadonlyMap<WorkspaceId, WorkspaceRow>,
  here: Place | undefined,
): ReadonlySet<string> {
  const [stored, setStored] = useStored<string[]>(localStorage, 'disnodo:seen', []);
  const seen = useMemo(() => new Set(stored), [stored]);
  const isLooking = useSyncExternalStore(subscribeToLooking, looking);

  // Set while rendering, so a need that arrives on screen never shows in its row.
  const fresh = isLooking ? newlySeen(rows, here, seen) : [];
  if (fresh.length === 0) return seen;
  const next = [...stored, ...fresh].slice(-keptKeys);
  setStored(next);
  return new Set(next);
}
