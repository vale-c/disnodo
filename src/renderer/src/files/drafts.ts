import { useSyncExternalStore } from 'react';
import type { WorkspaceId } from '@shared/workspace';

/** Edits to a file that are not saved yet, and the file as it was when they began. */
export interface Draft {
  readonly text: string;
  /** The file's text and version on disk that the edits start from. */
  readonly baseText: string;
  readonly baseVersion: string;
}

/**
 * Unsaved edits outlive the editor: leaving a file, the Files tab or the workspace keeps them,
 * a reload of the window restores them, and quitting asks before losing them.
 */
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

/** Keeps `draft` for the file, or forgets it when there is nothing left to save. */
export function setDraft(id: WorkspaceId, path: string, draft: Draft | undefined): void {
  const key = keyOf(id, path);
  const had = drafts.get(key);
  if (draft && draft.text !== draft.baseText) drafts.set(key, draft);
  else if (had) drafts.delete(key);
  else return;
  // Typing changes only the text; the set of files with drafts is what readers follow.
  if (!had !== !drafts.has(key)) changed();
  else storeTimer ??= setTimeout(store, 300);
}

/** The paths of one workspace that hold unsaved edits. */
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

// A reloaded window tells main again which files hold edits.
if (drafts.size > 0) changed();
