import type { ProjectId, ProjectInfo, WorkspaceId, WorkspaceInfo } from '@shared/workspace';
import { slotOrder } from './slots';

/** What the window is focused on: a workspace, or a workspace being created in a project. */
export type Selection =
  | { readonly kind: 'workspace'; readonly id: WorkspaceId }
  | { readonly kind: 'new'; readonly projectId: ProjectId };

/**
 * The selection to show: the chosen one while it still exists, otherwise the
 * workspace in slot 1, otherwise a new workspace in the first project.
 */
export function resolveSelection(
  chosen: Selection | undefined,
  projects: readonly ProjectInfo[],
  workspaces: readonly WorkspaceInfo[],
): Selection | undefined {
  if (chosen?.kind === 'workspace' && workspaces.some((item) => item.id === chosen.id)) {
    return chosen;
  }
  if (chosen?.kind === 'new' && projects.some((item) => item.id === chosen.projectId)) {
    return chosen;
  }
  const [first] = slotOrder(projects, workspaces);
  if (first) return { kind: 'workspace', id: first.id };
  const project = projects[0];
  return project && { kind: 'new', projectId: project.id };
}
