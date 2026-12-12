import { slotNumbers, type SlotNumber } from '@shared/keymap';
import type { ProjectInfo, WorkspaceId, WorkspaceInfo } from '@shared/workspace';

export function slotOrder(
  projects: readonly ProjectInfo[],
  workspaces: readonly WorkspaceInfo[],
): readonly WorkspaceInfo[] {
  return [...projects.map(({ id }) => id), null].flatMap((projectId) =>
    workspaces.filter((workspace) => workspace.projectId === projectId && !workspace.archived),
  );
}

export function slotOf(order: readonly WorkspaceInfo[], id: WorkspaceId): SlotNumber | undefined {
  const place = order.findIndex((workspace) => workspace.id === id) + 1;
  return slotNumbers.find((slot) => slot === place);
}
