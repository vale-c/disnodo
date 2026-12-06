import { describe, expect, it } from 'vitest';
import type { ProgramRecord, TerminalSessionId, TerminalSessionInfo } from '@shared/terminal';
import type { WorkspaceId } from '@shared/workspace';
import { sessionGlyph, sessionStatusText } from './session-state';

function session(
  programs: readonly ProgramRecord[],
  status: TerminalSessionInfo['status'] = { kind: 'running', pid: 1 },
): TerminalSessionInfo {
  return {
    id: 'session' as TerminalSessionId,
    workspaceId: 'workspace' as WorkspaceId,
    title: 'claude',
    cwd: '/',
    size: { cols: 80, rows: 24 },
    status,
    createdAt: 0,
    programs,
  };
}

const describeState = (programs: readonly ProgramRecord[]) => {
  const info = session(programs);
  return [sessionGlyph(info), sessionStatusText(info)];
};

describe('session state', () => {
  it('says only that the process runs when no program reports anything', () => {
    expect(describeState([])).toEqual(['live', 'running']);
    expect(describeState([{ id: '', source: 'agent', state: 'idle' }])).toEqual([
      'live',
      'running',
    ]);
  });

  it('describes what a program reports, in plain words', () => {
    expect(describeState([{ id: '', source: 'agent', state: 'working', progress: 40 }])).toEqual([
      'active',
      'working 40%',
    ]);
    expect(
      describeState([{ id: '', source: 'agent', state: 'blocked', kind: 'permission' }]),
    ).toEqual(['attention', 'needs approval']);
    expect(describeState([{ id: '', source: 'agent', state: 'blocked' }])).toEqual([
      'attention',
      'needs input',
    ]);
    expect(describeState([{ id: '', source: 'agent', state: 'done' }])).toEqual([
      'idle',
      'turn ended',
    ]);
    expect(describeState([{ id: '', source: 'agent', state: 'error' }])).toEqual([
      'idle',
      'stopped',
    ]);
  });

  it('lets the record that most needs the user speak for the session', () => {
    expect(
      describeState([
        { id: '', source: 'agent', state: 'idle', app: 'codex' },
        { id: 'startup/trust', source: 'agent', state: 'blocked' },
        { id: 'build', source: 'agent', state: 'working' },
      ]),
    ).toEqual(['attention', 'needs input']);
  });

  it('reports how the process ended over anything a program said', () => {
    const exited = session([{ id: '', source: 'agent', state: 'done' }], {
      kind: 'exited',
      exitCode: 2,
      signal: null,
    });
    expect([sessionGlyph(exited), sessionStatusText(exited)]).toEqual(['failure', 'exit 2']);
  });
});
