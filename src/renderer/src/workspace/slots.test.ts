import { describe, expect, it } from 'vitest';
import type { ProjectId, ProjectInfo, WorkspaceId, WorkspaceInfo } from '@shared/workspace';
import { slotOf, slotOrder } from './slots';

const project = (id: string) => ({ id: id as ProjectId }) as ProjectInfo;
const workspace = (id: string, projectId: string, archived = false) =>
  ({ id: id as WorkspaceId, projectId: projectId as ProjectId, archived }) as WorkspaceInfo;

describe('slotOf', () => {
  it('numbers active workspaces 1 to 9, grouped by project in catalog order', () => {
    const order = slotOrder(
      [project('A'), project('B')],
      [
        workspace('b1', 'B'),
        workspace('a1', 'A'),
        workspace('gone', 'A', true),
        ...Array.from({ length: 8 }, (_, i) => workspace(`a${i + 2}`, 'A')),
      ],
    );
    expect(slotOf(order, 'a1' as WorkspaceId)).toBe(1);
    expect(slotOf(order, 'a2' as WorkspaceId)).toBe(2);
    expect(slotOf(order, 'gone' as WorkspaceId)).toBeUndefined();
    expect(slotOf(order, 'b1' as WorkspaceId)).toBeUndefined();
  });
});
