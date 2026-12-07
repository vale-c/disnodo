import { describe, expect, it } from 'vitest';
import type { ProjectId, ProjectInfo, WorkspaceId, WorkspaceInfo } from '@shared/workspace';
import { workspaceActions } from './actions';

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
    const idle = workspaceActions(workspace(), project('pnpm dev'));
    expect(idle).toEqual(['start', 'setup', 'reveal', 'copy-path', 'copy-branch', 'archive']);
    const running = workspaceActions(
      workspace({ environment: { phase: 'running', since: 0, page: null } }),
      project('pnpm dev'),
    );
    expect(running.slice(0, 2)).toEqual(['stop', 'restart']);
    expect(running).not.toContain('setup');
    expect(workspaceActions(workspace(), project(''))).not.toContain('start');
    expect(workspaceActions(workspace(), undefined)).not.toContain('start');
  });

  it('offers an archived workspace its way back and its path, and nothing that runs', () => {
    expect(workspaceActions(workspace({ archived: true }), project('pnpm dev'))).toEqual([
      'copy-path',
      'copy-branch',
      'restore',
    ]);
  });

  it('offers to forget only a workspace whose folder was seen gone or half-made', () => {
    expect(workspaceActions(workspace({ checkout: { kind: 'missing' } }), undefined)).toEqual([
      'copy-branch',
      'forget',
    ]);
    expect(workspaceActions(workspace({ checkout: { kind: 'unknown' } }), undefined)).toEqual([
      'copy-branch',
    ]);
    expect(
      workspaceActions(workspace({ checkout: { kind: 'missing' }, archived: true }), undefined),
    ).toEqual(['copy-branch', 'restore']);
  });
});
