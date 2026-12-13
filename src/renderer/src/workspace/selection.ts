import type { ProjectId, ProjectInfo, WorkspaceId, WorkspaceInfo } from '@shared/workspace';
import { slotOrder } from './slots';

export type Selection =
  | { readonly kind: 'workspace'; readonly id: WorkspaceId }
  | { readonly kind: 'new'; readonly projectId: ProjectId | null; readonly themeRequest?: true };

export function resolveSelection(
  chosen: Selection | undefined,
  projects: readonly ProjectInfo[],
  workspaces: readonly WorkspaceInfo[],
): Selection {
  if (chosen?.kind === 'workspace' && workspaces.some((item) => item.id === chosen.id)) {
    return chosen;
  }
  if (
    chosen?.kind === 'new' &&
    (chosen.projectId === null || projects.some((item) => item.id === chosen.projectId))
  ) {
    return chosen;
  }
  const [first] = slotOrder(projects, workspaces);
  if (first) return { kind: 'workspace', id: first.id };
  return { kind: 'new', projectId: projects[0]?.id ?? null };
}
