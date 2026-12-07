import { describe, expect, it } from 'vitest';
import type { ProjectId, ProjectInfo, WorkspaceId, WorkspaceInfo } from '@shared/workspace';
import { slotOf, slotOrder } from './slots';

const project = (id: string) => ({ id: id as ProjectId }) as ProjectInfo;
const workspace = (id: string, projectId: string, archived = false) =>
  ({ id: id as WorkspaceId, projectId: projectId as ProjectId, archived }) as WorkspaceInfo;
const ids = (order: readonly WorkspaceInfo[]) => order.map((item) => item.id);

describe('slotOrder', () => {
  it('lists a project’s workspaces together, projects in catalog order', () => {
    const order = slotOrder(
      [project('A'), project('B')],
      [workspace('a1', 'A'), workspace('b1', 'B'), workspace('a2', 'A')],
    );
    expect(ids(order)).toEqual(['a1', 'a2', 'b1']);
  });

  it('leaves archived workspaces out, so the ones after them move up', () => {
    const projects = [project('A')];
    const all = [workspace('a1', 'A'), workspace('a2', 'A'), workspace('a3', 'A')];
    const order = slotOrder(projects, all);
    expect(slotOf(order, 'a3' as WorkspaceId)).toBe(3);
    const archived = slotOrder(projects, [all[0]!, workspace('a2', 'A', true), all[2]!]);
    expect(slotOf(archived, 'a3' as WorkspaceId)).toBe(2);
    expect(slotOf(archived, 'a2' as WorkspaceId)).toBeUndefined();
  });
});

describe('slotOf', () => {
  const projects = [project('A')];
  const workspaces = Array.from({ length: 10 }, (_, index) => workspace(`w${index + 1}`, 'A'));
  const order = slotOrder(projects, workspaces);

  it('numbers from 1 to 9', () => {
    expect(slotOf(order, 'w1' as WorkspaceId)).toBe(1);
    expect(slotOf(order, 'w9' as WorkspaceId)).toBe(9);
  });

  it('gives the tenth no slot, and an unknown id none', () => {
    expect(slotOf(order, 'w10' as WorkspaceId)).toBeUndefined();
    expect(slotOf(order, 'nope' as WorkspaceId)).toBeUndefined();
  });
});
