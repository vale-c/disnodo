import type {
  ChangeSummary,
  PullRequestInfo,
  WorkspaceChanges,
  WorkspaceId,
} from '@shared/workspace';
import { usePolled } from './usePolled';

export type ChangesState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly error: string }
  | { readonly kind: 'ready'; readonly changes: WorkspaceChanges };

/** The workspace's changes, as an agent writes them. */
export function useChanges(id: WorkspaceId | undefined): ChangesState {
  const { value } = usePolled<ChangesState>(
    id,
    async () => {
      if (!id) return undefined;
      const result = await window.disnodo.workspaces.changes(id);
      return result.ok
        ? { kind: 'ready', changes: result.value }
        : { kind: 'failed', error: result.error };
    },
    1_500,
  );
  return value ?? { kind: 'loading' };
}

const none = {};

/** Changed files and lines for every active workspace, for the sidebar. */
export function useChangeSummaries(): Partial<Record<WorkspaceId, ChangeSummary>> {
  return (
    usePolled('', () => window.disnodo.workspaces.changeSummaries(), 4_000, true).value ?? none
  );
}

/** Each active workspace's newest pull request; `workspaces` keys the active ones, so a new one reads at once. */
export function usePullRequests(workspaces: string): Partial<Record<WorkspaceId, PullRequestInfo>> {
  return (
    usePolled(workspaces, () => window.disnodo.workspaces.pullRequests(), 60_000, true).value ??
    none
  );
}
