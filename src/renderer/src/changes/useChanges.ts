import type { ChangeSummary, PullRequestInfo, WorkspaceId } from '@shared/workspace';
import { useLoaded } from '../files/useFiles';
import { usePolled } from '../live';

export function useChanges(id: WorkspaceId | undefined) {
  return useLoaded(id, id && (() => window.disnodo.workspaces.changes(id)), 1_500);
}

const none = {};

export function useChangeSummaries(): Partial<Record<WorkspaceId, ChangeSummary>> {
  return (
    usePolled('', () => window.disnodo.workspaces.changeSummaries(), 4_000, true).value ?? none
  );
}

/** `workspaces` keys the active ones, so a new one reads at once. */
export function usePullRequests(workspaces: string): Partial<Record<WorkspaceId, PullRequestInfo>> {
  return (
    usePolled(workspaces, () => window.disnodo.workspaces.pullRequests(), 60_000, true).value ??
    none
  );
}
