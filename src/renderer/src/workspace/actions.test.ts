import { describe, expect, it } from 'vitest';
import type { ProjectId, ProjectInfo, WorkspaceId, WorkspaceInfo } from '@shared/workspace';
import { isProjectForgettable, workspaceActions } from './actions';

const workspace = (patch: Partial<WorkspaceInfo> = {}): WorkspaceInfo => ({
  id: 'w' as WorkspaceId,
  projectId: 'p' as ProjectId,
  name: 'fix-login',
  branch: 'fix-login',
  path: '/home/dev/w/fix-login',
  displayPath: '~/w/fix-login',
  archived: false,
  checkout: { kind: 'ready', branch: 'fix-login' },
  ports: [41000],
  prepared: true,
  environment: { phase: 'idle' },
  ...patch,
});

const project = (run: string): ProjectInfo => ({
  id: 'p' as ProjectId,
  name: 'shop',
  gone: false,
  displayRoot: '~/shop',
  base: 'main',
  workspacesDisplayRoot: '~/w/shop',
  recipe: { kind: 'approved', recipe: { setup: '', run, files: [] }, fingerprint: 'f' },
  recipeRevision: null,
});

describe('workspaceActions', () => {
  it('offers a service only what its phase allows', () => {
    const idle = workspaceActions(workspace(), project('pnpm dev'), []);
    expect(idle).toEqual([
      'start',
      'setup',
      'rename',
      'reveal',
      'copy-path',
      'copy-branch',
      'archive',
    ]);
    const running = workspaceActions(
      workspace({ environment: { phase: 'running', since: 0, page: null } }),
      project('pnpm dev'),
      [],
    );
    expect(running.slice(0, 2)).toEqual(['stop', 'restart']);
    expect(running).not.toContain('setup');
    expect(workspaceActions(workspace(), project(''), [])).not.toContain('start');
    expect(workspaceActions(workspace(), undefined, [])).not.toContain('start');
  });

  it('offers an archived workspace its way back and its path, and nothing that runs', () => {
    const archived = workspace({ archived: true });
    const other = workspace({ id: 'b' as WorkspaceId });
    expect(workspaceActions(archived, project('pnpm dev'), [other])).toEqual([
      'copy-path',
      'copy-branch',
      'restore',
    ]);
  });

  it('offers to forget only a workspace whose folder was seen gone or half-made', () => {
    expect(workspaceActions(workspace({ checkout: { kind: 'missing' } }), undefined, [])).toEqual([
      'rename',
      'copy-branch',
      'forget',
    ]);
    expect(workspaceActions(workspace({ checkout: { kind: 'unknown' } }), undefined, [])).toEqual([
      'rename',
      'copy-branch',
    ]);
    expect(
      workspaceActions(workspace({ checkout: { kind: 'missing' }, archived: true }), undefined, []),
    ).toEqual(['copy-branch', 'restore']);
  });

  it('offers a move only towards a place the list has', () => {
    const first = workspace({ id: 'a' as WorkspaceId });
    const middle = workspace({ id: 'b' as WorkspaceId });
    const last = workspace({ id: 'c' as WorkspaceId });
    const listed = [first, middle, last];
    const moves = (target: WorkspaceInfo, among = listed) =>
      workspaceActions(target, undefined, among).filter((action) => action.startsWith('move-'));
    expect(moves(first)).toEqual(['move-down']);
    expect(moves(middle)).toEqual(['move-up', 'move-down']);
    expect(moves(last)).toEqual(['move-up']);
    expect(moves(first, [first])).toEqual([]);
  });
});

describe('isProjectForgettable', () => {
  it('lets a project go when it has no workspaces or its folder is gone', () => {
    const shop = project('');
    const own = [workspace({ archived: true })];
    expect(isProjectForgettable(shop, [])).toBe(true);
    expect(isProjectForgettable(shop, own)).toBe(false);
    expect(isProjectForgettable({ ...shop, gone: true }, own)).toBe(true);
    expect(isProjectForgettable(shop, [workspace({ projectId: 'other' as ProjectId })])).toBe(true);
  });
});
