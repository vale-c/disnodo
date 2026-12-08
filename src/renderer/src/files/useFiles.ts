import { useEffect, useState } from 'react';
import type { CommandResult } from '@shared/ipc';
import type { FileContent, WorkspaceFiles, WorkspaceId } from '@shared/workspace';

export type Loaded<T> =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly error: string }
  | { readonly kind: 'ready'; readonly value: T };

/** How often the file list follows what an agent adds or removes. */
const listPollMs = 4_000;
/** How often an open file follows what an agent writes. */
const filePollMs = 1_500;

/** The workspace's files, read again while the window is visible. */
export function useFiles(id: WorkspaceId | undefined): Loaded<WorkspaceFiles> {
  return usePolledResult(id, id && (() => window.disnodo.workspaces.files(id)), listPollMs);
}

/** One file's contents, read again while it is open. */
export function useFileContent(
  id: WorkspaceId | undefined,
  path: string | undefined,
): Loaded<FileContent> {
  return usePolledResult(
    id && path ? `${id}\0${path}` : undefined,
    id && path ? () => window.disnodo.workspaces.readFile(id, path) : undefined,
    filePollMs,
  );
}

function usePolledResult<T>(
  key: string | undefined,
  /** Reads what `key` names; the key alone decides when to read again. */
  read: (() => Promise<CommandResult<T>>) | undefined,
  ms: number,
): Loaded<T> {
  const [loaded, setLoaded] = useState<{ key: string; state: Loaded<T>; json: string }>();
  useEffect(() => {
    if (!key || !read) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      if (document.visibilityState === 'visible') {
        const result = await read();
        if (!current) return;
        const state: Loaded<T> = result.ok
          ? { kind: 'ready', value: result.value }
          : { kind: 'failed', error: result.error };
        const json = JSON.stringify(state);
        // The same answer keeps the same object, so nothing renders again.
        setLoaded((previous) =>
          previous?.key === key && previous.json === json ? previous : { key, state, json },
        );
      }
      if (current) timer = setTimeout(() => void poll(), ms);
    };
    void poll();
    return () => {
      current = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ms]);
  return loaded && loaded.key === key ? loaded.state : { kind: 'loading' };
}
