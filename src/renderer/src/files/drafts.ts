import { useSyncExternalStore } from 'react';
import type { WorkspaceId } from '@shared/workspace';

export interface Draft {
  readonly text: string;
  readonly baseText: string;
  readonly baseVersion: string;
}

// Drafts outlive the editor and a window reload; quitting asks before losing them.
const storageKey = 'disnodo.drafts';
const keyOf = (id: WorkspaceId, path: string) => `${id}\0${path}`;

const drafts = new Map<string, Draft>(readStored());
const listeners = new Set<() => void>();
let snapshot = 0;
let storeTimer: ReturnType<typeof setTimeout> | undefined;

function readStored(): [string, Draft][] {
  try {
    const parsed: unknown = JSON.parse(sessionStorage.getItem(storageKey) ?? '[]');
    return Array.isArray(parsed) ? (parsed as [string, Draft][]) : [];
  } catch {
    return [];
  }
}

function store(): void {
  storeTimer = undefined;
  try {
    sessionStorage.setItem(storageKey, JSON.stringify([...drafts]));
  } catch {
    // Without storage, a reload loses the drafts; quitting still asks first.
  }
}

function changed(): void {
  snapshot += 1;
  for (const listener of listeners) listener();
  storeTimer ??= setTimeout(store, 300);
  window.disnodo.workspaces.reportUnsaved([
    ...new Set([...drafts.keys()].map((key) => key.slice(key.indexOf('\0') + 1))),
  ]);
}

export function draftOf(id: WorkspaceId, path: string): Draft | undefined {
  return drafts.get(keyOf(id, path));
}

export function setDraft(id: WorkspaceId, path: string, draft: Draft | undefined): void {
  const key = keyOf(id, path);
  const had = drafts.get(key);
  if (draft && draft.text !== draft.baseText) drafts.set(key, draft);
  else if (had) drafts.delete(key);
  else return;
  // Readers follow the set of drafted files, not each keystroke.
  if (!had !== !drafts.has(key)) changed();
  else storeTimer ??= setTimeout(store, 300);
}

export function useDraftPaths(id: WorkspaceId): ReadonlySet<string> {
  useSyncExternalStore(subscribe, () => snapshot);
  const prefix = `${id}\0`;
  return new Set(
    [...drafts.keys()]
      .filter((key) => key.startsWith(prefix))
      .map((key) => key.slice(prefix.length)),
  );
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// A reloaded window tells main again which files hold drafts.
if (drafts.size > 0) changed();
