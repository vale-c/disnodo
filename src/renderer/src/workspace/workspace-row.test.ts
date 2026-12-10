import { describe, expect, it } from 'vitest';
import type { ReportedProgram, TerminalSessionId, TerminalSessionInfo } from '@shared/terminal';
import type { ProjectId, WorkspaceId, WorkspaceInfo } from '@shared/workspace';
import { workspaceRow } from './workspace-row';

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

const agent = (id: string, ...reported: ReportedProgram[]): TerminalSessionInfo => ({
  id: id as TerminalSessionId,
  workspaceId: 'w' as WorkspaceId,
  title: 'claude',
  cwd: '/',
  size: { cols: 80, rows: 24 },
  status: { kind: 'running', pid: 1 },
  createdAt: 0,
  agent: 'claude',
  programs: reported.map((r) => ({ ...r, source: 'agent', since: 0 })),
});

describe('workspaceRow', () => {
  it('merges every session and the service into one ordered list, led by the busiest agent', () => {
    const row = workspaceRow(
      workspace({ environment: { phase: 'exited', since: 0, exit: { code: 1, signal: null } } }),
      [
        agent('one', { id: '', state: 'done' }),
        agent('two', { id: '', state: 'blocked', kind: 'question' }),
        agent('three', { id: '', state: 'working' }),
      ],
    );
    if (row.kind !== 'usable') throw new Error(row.kind);
    expect(row.needs.map((need) => need.kind)).toEqual(['answer', 'server', 'result']);
    expect(row.lead.label).toBe('Claude Code working');
    // The failing service is already a need, so the row does not print it twice.
    expect(row.serviceText).toBe('');
  });

  it('shows a missing or interrupted checkout instead of anything its sessions report', () => {
    const blocked = agent('one', { id: '', state: 'blocked' });
    expect(workspaceRow(workspace({ checkout: { kind: 'missing' } }), [blocked])).toEqual({
      kind: 'unavailable',
      text: 'missing',
    });
    expect(workspaceRow(workspace({ checkout: { kind: 'incomplete' } }), [blocked])).toEqual({
      kind: 'unavailable',
      text: 'interrupted',
    });
    expect(workspaceRow(workspace({ archived: true }), [blocked])).toEqual({ kind: 'archived' });
  });
});
