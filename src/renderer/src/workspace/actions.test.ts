import { describe, expect, it } from 'vitest';
import type { ProjectId, ProjectInfo, WorkspaceId, WorkspaceInfo } from '@shared/workspace';
import { editorChoices, isProjectForgettable, workspaceActions } from './actions';
import { attemptNames, siblingAttempts } from './attempts';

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
      'delete',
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
      'delete',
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

  it('offers the page only while the service serves one', () => {
    const serving = workspace({
      environment: {
        phase: 'running',
        since: 0,
        page: { url: 'http://localhost:41000/', port: 41000 },
      },
    });
    expect(workspaceActions(serving, project('pnpm dev'), [])).toContain('open-page');
    const starting = workspace({ environment: { phase: 'running', since: 0, page: null } });
    expect(workspaceActions(starting, project('pnpm dev'), [])).not.toContain('open-page');
    expect(workspaceActions(workspace(), project('pnpm dev'), [])).not.toContain('open-page');
  });

  it('offers the chosen editor, or every editor found while none is chosen', () => {
    const found = [
      { id: 'vscode', name: 'VS Code' },
      { id: 'zed', name: 'Zed' },
    ] as const;
    const offered = (chosen: 'vscode' | 'zed' | null, patch: Partial<WorkspaceInfo> = {}) =>
      workspaceActions(workspace(patch), undefined, [], { found, chosen }).filter((action) =>
        action.startsWith('open-in:'),
      );
    expect(offered(null)).toEqual(['open-in:vscode', 'open-in:zed']);
    expect(offered('zed')).toEqual(['open-in:zed']);
    // Only a workspace with a folder to open.
    expect(offered('zed', { archived: true })).toEqual([]);
    expect(offered(null, { checkout: { kind: 'missing' } })).toEqual([]);
    expect(workspaceActions(workspace(), undefined, [], { found: [], chosen: null })).toEqual(
      workspaceActions(workspace(), undefined, []),
    );
    // After the folder.
    const listed = workspaceActions(workspace(), undefined, [], { found, chosen: 'zed' });
    expect(listed[listed.indexOf('reveal') + 1]).toBe('open-in:zed');

    // The palette changes a choice that exists, to an editor that is not it.
    expect(editorChoices({ found, chosen: null })).toEqual([]);
    expect(editorChoices({ found, chosen: 'zed' })).toEqual([
      { id: 'vscode', title: 'Use VS Code as the editor' },
    ]);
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

describe('attempts', () => {
  it('names each attempt for its task and agent, numbering an agent that repeats', () => {
    expect(attemptNames('Fix login', ['Claude Code'])).toEqual(['Fix login']);
    expect(attemptNames('Fix login', ['Claude Code', 'Codex', 'Claude Code'])).toEqual([
      'Fix login · Claude Code',
      'Fix login · Codex',
      'Fix login · Claude Code 2',
    ]);
  });

  it('offers to keep one attempt while others at its task are listed', () => {
    const [claude, codex, again] = attemptNames('Fix login', [
      'Claude Code',
      'Codex',
      'Claude Code',
    ]);
    const at = (name = '', id = name) => workspace({ id: id as WorkspaceId, name });
    const kept = at(claude);
    const listed = [
      kept,
      at(codex),
      at(again),
      // Another task, a name that only looks like an attempt and another project's attempt.
      at('Fix logout · Codex'),
      at('Fix login · notes'),
      workspace({ id: 'q' as WorkspaceId, projectId: 'other' as ProjectId, name: codex ?? '' }),
    ];
    expect(siblingAttempts(kept, listed).map(({ name }) => name)).toEqual([codex, again]);
    expect(workspaceActions(kept, undefined, listed)).toContain('keep');
    expect(siblingAttempts(at('Fix login'), listed)).toEqual([]);
    expect(workspaceActions(kept, undefined, [kept])).not.toContain('keep');
  });
});
