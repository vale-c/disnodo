import { describe, expect, it } from 'vitest';
import type { BranchInfo, WorkspaceInfo } from '@shared/workspace';
import { attemptBranches, pickerRows, type Row } from './destination';

const branch = (name: string, extra: Partial<BranchInfo> = {}): BranchInfo => ({
  name,
  commit: 'abc1234',
  date: 0,
  holder: null,
  remote: null,
  ...extra,
});
const workspace = (name: string, branchName: string) =>
  ({ id: name, name, branch: branchName, archived: false }) as unknown as WorkspaceInfo;

const label = (row: Row) =>
  row.kind === 'create'
    ? `new ${row.branch ?? '(made up)'}`
    : row.kind === 'workspace'
      ? `go to ${row.workspace.name}`
      : `${row.blocked ? 'blocked' : 'branch'} ${row.branch.name}`;

const branches = [
  branch('develop'),
  branch('release/1.4'),
  branch('feat/sidebar', {
    holder: {
      displayPath: '~/w/sidebar',
      workspace: { name: 'Sidebar', archived: false },
      gone: false,
    },
  }),
  branch('outside', { holder: { displayPath: '~/elsewhere', workspace: null, gone: false } }),
  branch('origin/only-remote', { remote: 'origin' }),
];
const workspaces = [workspace('Sidebar', 'feat/sidebar')];

describe('pickerRows', () => {
  it('offers a new branch first, then workspaces, then the free branches', () => {
    expect(pickerRows('', branches, workspaces).map(label)).toEqual([
      'new (made up)',
      'go to Sidebar',
      'branch develop',
      'branch release/1.4',
      'blocked outside',
      'branch origin/only-remote',
    ]);
  });

  it('never offers a new branch under a name that is taken, and puts the match first', () => {
    expect(pickerRows('release/1.4', branches, workspaces).map(label)[0]).toBe(
      'branch release/1.4',
    );
    expect(pickerRows('release/1.4', branches, workspaces).map(label)).not.toContain(
      'new release/1.4',
    );
    expect(pickerRows('feat/sidebar', branches, workspaces).map(label)[0]).toBe('go to Sidebar');
  });

  it('shows the name Git will get for what was typed', () => {
    expect(pickerRows('Fix Login', branches, workspaces).map(label)[0]).toBe('new Fix-Login');
    // A remote branch's name is free locally, so a new one may take it.
    expect(pickerRows('only-remote', branches, workspaces).map(label)[0]).toBe('new only-remote');
  });
});

describe('attemptBranches', () => {
  it('numbers past every taken name', () => {
    expect(attemptBranches('fix', 3, new Set(['fix-2']))).toEqual(['fix', 'fix-3', 'fix-4']);
  });
});
