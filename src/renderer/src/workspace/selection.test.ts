import { describe, expect, it } from 'vitest';
import type { ProjectId, ProjectInfo, WorkspaceId, WorkspaceInfo } from '@shared/workspace';
import { resolveSelection, type Selection } from './selection';

const project = (id: string) => ({ id: id as ProjectId }) as ProjectInfo;
const workspace = (id: string, archived = false, projectId = 'p') =>
  ({ id: id as WorkspaceId, projectId: projectId as ProjectId, archived }) as WorkspaceInfo;
const chosen = (id: string): Selection => ({ kind: 'workspace', id: id as WorkspaceId });

describe('resolveSelection', () => {
  it('keeps the chosen workspace, even archived, while it exists', () => {
    const workspaces = [workspace('new'), workspace('a'), workspace('b', true)];
    expect(resolveSelection(chosen('b'), [project('p')], workspaces)).toEqual(chosen('b'));
  });

  it('when the chosen one is gone, moves to slot 1, else to a new workspace', () => {
    const projects = [project('p'), project('q')];
    const workspaces = [workspace('q1', false, 'q'), workspace('p0', true), workspace('p1')];
    expect(resolveSelection(chosen('gone'), projects, workspaces)).toEqual(chosen('p1'));
    expect(resolveSelection(chosen('gone'), projects, [workspace('a', true)])).toEqual({
      kind: 'new',
      projectId: 'p',
    });
  });
});
