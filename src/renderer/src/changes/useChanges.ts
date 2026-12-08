import { useEffect, useState } from 'react';
import type {
  ChangeSummary,
  PullRequestInfo,
  WorkspaceChanges,
  WorkspaceId,
} from '@shared/workspace';

/** How often what an agent writes shows up while the changes are on screen. */
const changesPollMs = 1_500;
/** How often the sidebar's counts follow the work. */
const summariesPollMs = 4_000;
const pullRequestsPollMs = 60_000;

export type ChangesState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly error: string }
  | { readonly kind: 'ready'; readonly changes: WorkspaceChanges };

/** The workspace's changes, read again while the window is visible. */
export function useChanges(id: WorkspaceId | undefined): ChangesState {
  const [read, setRead] = useState<{ id: WorkspaceId; state: ChangesState }>();
  useEffect(() => {
    if (!id) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      if (document.visibilityState === 'visible') {
        const result = await window.disnodo.workspaces.changes(id);
        if (!current) return;
        setRead((previous) => {
          if (!result.ok) return { id, state: { kind: 'failed', error: result.error } };
          // The same patch keeps the same object, so nothing renders again.
          const before = previous?.id === id ? previous.state : undefined;
          if (before?.kind === 'ready' && samePatch(before.changes, result.value)) return previous;
          return { id, state: { kind: 'ready', changes: result.value } };
        });
      }
      if (current) timer = setTimeout(() => void poll(), changesPollMs);
    };
    void poll();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [id]);
  return read && read.id === id ? read.state : { kind: 'loading' };
}

function samePatch(a: WorkspaceChanges, b: WorkspaceChanges): boolean {
  return (
    a.patch === b.patch &&
    a.base === b.base &&
    a.truncated === b.truncated &&
    a.files.length === b.files.length &&
    a.files.every(
      (file, index) =>
        file.path === b.files[index]?.path &&
        file.additions === b.files[index].additions &&
        file.deletions === b.files[index].deletions,
    )
  );
}

const readSummaries = () => window.disnodo.workspaces.changeSummaries();
const readPullRequests = () => window.disnodo.workspaces.pullRequests();

/** Changed files and lines for every active workspace, for the sidebar. */
export function useChangeSummaries(): Partial<Record<WorkspaceId, ChangeSummary>> {
  return usePolled(readSummaries, summariesPollMs);
}

/**
 * Each active workspace's newest pull request, for the sidebar. GitHub is asked once a minute,
 * and again as soon as `workspaces` (a key of the active ones) changes.
 */
export function usePullRequests(workspaces: string): Partial<Record<WorkspaceId, PullRequestInfo>> {
  return usePolled(readPullRequests, pullRequestsPollMs, workspaces);
}

/** A per-workspace record read again every `ms` while the window is visible. */
function usePolled<T>(
  read: () => Promise<Partial<Record<WorkspaceId, T>>>,
  ms: number,
  /** Reads again at once when it changes. */
  key = '',
): Partial<Record<WorkspaceId, T>> {
  const [values, setValues] = useState<Partial<Record<WorkspaceId, T>>>({});
  useEffect(() => {
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      if (document.visibilityState === 'visible') {
        const next = await read();
        if (!current) return;
        setValues((previous) =>
          JSON.stringify(previous) === JSON.stringify(next) ? previous : next,
        );
      }
      if (current) timer = setTimeout(() => void poll(), ms);
    };
    void poll();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [read, ms, key]);
  return values;
}
