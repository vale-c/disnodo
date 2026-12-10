import { describe, expect, it } from 'vitest';
import type { ReportedProgram, TerminalSessionId, TerminalSessionInfo } from '@shared/terminal';
import type { WorkspaceId } from '@shared/workspace';
import { sessionLine, sessionToShow } from './session-state';

const session = (
  reported: readonly ReportedProgram[],
  patch: Partial<TerminalSessionInfo> = {},
): TerminalSessionInfo => ({
  id: 'session' as TerminalSessionId,
  workspaceId: 'workspace' as WorkspaceId,
  title: 'claude',
  cwd: '/',
  size: { cols: 80, rows: 24 },
  status: { kind: 'running', pid: 1 },
  createdAt: 0,
  agent: 'claude',
  programs: reported.map((r) => ({ ...r, source: 'agent', since: 0 })),
  ...patch,
});

describe('sessionLine', () => {
  it('lets a failed exit speak over the reports, then the most pressing need, then the activity', () => {
    const reports: ReportedProgram[] = [
      { id: '', state: 'working' },
      { id: 'b', state: 'blocked', kind: 'permission' },
    ];
    expect(
      sessionLine(session(reports, { status: { kind: 'exited', exitCode: 2, signal: null } })),
    ).toEqual({ glyph: 'failure', text: 'exit 2' });
    expect(sessionLine(session(reports))).toEqual({ glyph: 'attention', text: 'approve' });
    expect(sessionLine(session(reports.slice(0, 1)))).toEqual({ glyph: 'active', text: 'working' });
  });

  it('never reads a session from an earlier run as running', () => {
    expect(sessionLine(session([], { status: { kind: 'past' } }))).toEqual({
      glyph: 'idle',
      text: 'not running',
    });
  });
});

describe('sessionToShow', () => {
  const past = session([], { id: 'past' as TerminalSessionId, status: { kind: 'past' } });
  const first = session([], { id: 'first' as TerminalSessionId });
  const second = session([], { id: 'second' as TerminalSessionId });

  it('shows the last one shown, else a live terminal before what an earlier run left', () => {
    expect(sessionToShow([past, first, second], second.id)).toBe(second);
    expect(sessionToShow([past, first, second], 'closed' as TerminalSessionId)).toBe(first);
    expect(sessionToShow([past], undefined)).toBe(past);
    expect(sessionToShow([], undefined)).toBeUndefined();
  });
});
