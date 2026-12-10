import type { CommandResult } from '@shared/ipc';
import type { FileContent, WorkspaceFiles, WorkspaceId } from '@shared/workspace';
import { usePolled } from '../changes/usePolled';

export type Loaded<T> =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly error: string }
  | { readonly kind: 'ready'; readonly value: T };

/** The workspace's files, as an agent adds and removes them. */
export function useFiles(id: WorkspaceId | undefined): Loaded<WorkspaceFiles> {
  return useLoaded(id, id && (() => window.disnodo.workspaces.files(id)), 4_000);
}

/** One file's contents, as an agent writes them. */
export function useFileContent(
  id: WorkspaceId | undefined,
  path: string | undefined,
): Loaded<FileContent> {
  return useLoaded(
    id && path ? `${id}\0${path}` : undefined,
    id && path ? () => window.disnodo.workspaces.readFile(id, path) : undefined,
    1_500,
  );
}

function useLoaded<T>(
  key: string | undefined,
  read: (() => Promise<CommandResult<T>>) | undefined,
  ms: number,
): Loaded<T> {
  const { value } = usePolled<Loaded<T>>(
    key,
    async () => {
      const result = await read?.();
      if (!result) return undefined;
      return result.ok
        ? { kind: 'ready', value: result.value }
        : { kind: 'failed', error: result.error };
    },
    ms,
  );
  return value ?? { kind: 'loading' };
}
