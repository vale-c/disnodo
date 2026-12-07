import { slotNumbers, type SlotNumber } from '@shared/keymap';
import type { ProjectInfo, WorkspaceId, WorkspaceInfo } from '@shared/workspace';

/**
 * Active workspaces in sidebar order: projects, then each project's workspaces,
 * both in catalog order. A workspace's slot is its place here, from 1.
 */
export function slotOrder(
  projects: readonly ProjectInfo[],
  workspaces: readonly WorkspaceInfo[],
): readonly WorkspaceInfo[] {
  return projects.flatMap((project) =>
    workspaces.filter((workspace) => workspace.projectId === project.id && !workspace.archived),
  );
}

/** The slot a key can reach: undefined past the ninth, and for a workspace that is not in the order. */
export function slotOf(order: readonly WorkspaceInfo[], id: WorkspaceId): SlotNumber | undefined {
  const place = order.findIndex((workspace) => workspace.id === id) + 1;
  return slotNumbers.find((slot) => slot === place);
}
