import { slotNumbers, type SlotNumber } from '@shared/keymap';
import type { ProjectInfo, WorkspaceId, WorkspaceInfo } from '@shared/workspace';

/** Unarchived workspaces in sidebar order; a workspace's slot is its place here, from 1. */
export function slotOrder(
  projects: readonly ProjectInfo[],
  workspaces: readonly WorkspaceInfo[],
): readonly WorkspaceInfo[] {
  return projects.flatMap((project) =>
    workspaces.filter((workspace) => workspace.projectId === project.id && !workspace.archived),
  );
}

export function slotOf(order: readonly WorkspaceInfo[], id: WorkspaceId): SlotNumber | undefined {
  const place = order.findIndex((workspace) => workspace.id === id) + 1;
  return slotNumbers.find((slot) => slot === place);
}
