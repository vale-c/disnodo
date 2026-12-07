import { useEffect, useState } from 'react';
import type { ChangeSummary, WorkspaceChanges, WorkspaceId } from '@shared/workspace';

/** How often what an agent writes shows up while the changes are on screen. */
const changesPollMs = 1_500;
/** How often the sidebar's counts follow the work. */
const summariesPollMs = 4_000;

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

/** Changed files and lines for every active workspace, for the sidebar. */
export function useChangeSummaries(): Partial<Record<WorkspaceId, ChangeSummary>> {
  const [summaries, setSummaries] = useState<Partial<Record<WorkspaceId, ChangeSummary>>>({});
  useEffect(() => {
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      if (document.visibilityState === 'visible') {
        const next = await window.disnodo.workspaces.changeSummaries();
        if (!current) return;
        setSummaries((previous) =>
          JSON.stringify(previous) === JSON.stringify(next) ? previous : next,
        );
      }
      if (current) timer = setTimeout(() => void read(), summariesPollMs);
    };
    void read();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, []);
  return summaries;
}
