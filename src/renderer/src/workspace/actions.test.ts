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
  missingPackageManager: null,
});

describe('workspaceActions', () => {
  it('never offers to run, reveal or archive a workspace that is archived or has no folder', () => {
    const serving = { phase: 'running', since: 0, page: null } as const;
    const runs = ['start', 'stop', 'restart', 'setup', 'reveal', 'archive', 'open-page'];
    for (const patch of [
      { archived: true },
      { checkout: { kind: 'missing' } },
      { checkout: { kind: 'unknown' } },
    ] as const) {
      const offered = workspaceActions(
        workspace({ ...patch, environment: serving }),
        project('pnpm dev'),
        [],
        { found: ['vscode', 'zed'], preferred: 'vscode' },
      );
      expect(
        offered.filter((action) => typeof action !== 'string' || runs.includes(action)),
      ).toEqual([]);
    }
    // Forget drops only the record of a folder seen gone; delete only a folder that is there.
    expect(workspaceActions(workspace({ checkout: { kind: 'missing' } }), undefined, [])).toEqual(
      expect.arrayContaining(['forget']),
    );
    expect(
      workspaceActions(workspace({ checkout: { kind: 'unknown' } }), undefined, []),
    ).not.toEqual(expect.arrayContaining(['forget']));
    expect(
      workspaceActions(workspace({ checkout: { kind: 'missing' } }), undefined, []),
    ).not.toContain('delete');
  });
});

describe('isProjectForgettable', () => {
  it('lets a project go only when it has no workspaces, archived or not, or its folder is gone', () => {
    const shop = project('');
    const own = [workspace({ archived: true })];
    expect(isProjectForgettable(shop, [])).toBe(true);
    expect(isProjectForgettable(shop, own)).toBe(false);
    expect(isProjectForgettable({ ...shop, gone: true }, own)).toBe(true);
  });
});
