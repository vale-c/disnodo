import { describe, expect, it } from 'vitest';
import type { ProjectId, ProjectInfo, WorkspaceId, WorkspaceInfo } from '@shared/workspace';
import { resolveSelection, type Selection } from './selection';

const project = (id: string) => ({ id: id as ProjectId }) as ProjectInfo;
const workspace = (id: string, archived = false, projectId = 'p') =>
  ({ id: id as WorkspaceId, projectId: projectId as ProjectId, archived }) as WorkspaceInfo;
const chosen = (id: string): Selection => ({ kind: 'workspace', id: id as WorkspaceId });

describe('resolveSelection', () => {
  it('keeps the chosen workspace whatever else changes around it', () => {
    const projects = [project('p')];
    expect(resolveSelection(chosen('b'), projects, [workspace('a'), workspace('b')])).toEqual(
      chosen('b'),
    );
    // A workspace appears ahead of it and the chosen one is archived.
    expect(
      resolveSelection(chosen('b'), projects, [
        workspace('new'),
        workspace('a'),
        workspace('b', true),
      ]),
    ).toEqual(chosen('b'));
  });

  it('keeps a workspace being created while its project exists', () => {
    const creating: Selection = { kind: 'new', projectId: 'p' as ProjectId };
    expect(resolveSelection(creating, [project('p')], [workspace('a')])).toEqual(creating);
  });

  it('falls back to slot 1, the first row on the rail, not the oldest workspace', () => {
    const workspaces = [workspace('q1', false, 'q'), workspace('p1')];
    expect(resolveSelection(chosen('gone'), [project('p'), project('q')], workspaces)).toEqual(
      chosen('p1'),
    );
  });

  it('moves only when the chosen one is gone: to the first active workspace, then to a new one', () => {
    const projects = [project('p'), project('q')];
    expect(
      resolveSelection(chosen('gone'), projects, [workspace('a', true), workspace('b')]),
    ).toEqual(chosen('b'));
    expect(resolveSelection(chosen('gone'), projects, [workspace('a', true)])).toEqual({
      kind: 'new',
      projectId: 'p',
    });
    expect(resolveSelection(undefined, [], [])).toBeUndefined();
  });
});
