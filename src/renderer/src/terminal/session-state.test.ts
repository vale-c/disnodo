import { describe, expect, it } from 'vitest';
import type {
  ProgramRecord,
  ReportedProgram,
  TerminalSessionId,
  TerminalSessionInfo,
} from '@shared/terminal';
import type { WorkspaceId } from '@shared/workspace';
import { clockTime, hasScreen, sessionLine, sessionToShow } from './session-state';

const agentSession = (
  programs: readonly ProgramRecord[],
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
  programs,
  ...patch,
});

const byAgent = (record: ReportedProgram): ProgramRecord => ({
  ...record,
  source: 'agent',
  since: 0,
});
const claimed = (record: ReportedProgram): ProgramRecord => ({
  ...record,
  source: 'unverified',
  since: 0,
  reporter: 'tail',
});

const quietSince = new Date(2026, 11, 7, 14, 32).getTime();

describe('sessionLine', () => {
  type Row = readonly [name: string, session: TerminalSessionInfo, glyph: string, text: string];
  const exited = (exitCode: number, signal: number | null) =>
    agentSession([byAgent({ id: '', state: 'done' })], {
      status: { kind: 'exited', exitCode, signal },
    });

  const rows: readonly Row[] = [
    ['process exited cleanly', exited(0, null), 'success', 'exited'],
    ['process exited with a code, over what it reported', exited(2, null), 'failure', 'exit 2'],
    ['process ended by a signal', exited(0, 9), 'failure', 'signal 9'],
    [
      'approve',
      agentSession([byAgent({ id: '', state: 'blocked', kind: 'permission', message: 'rm -rf' })]),
      'attention',
      'approve',
    ],
    [
      'answer',
      agentSession([byAgent({ id: '', state: 'blocked', kind: 'question' })]),
      'attention',
      'answer',
    ],
    [
      'sign in',
      agentSession([byAgent({ id: '', state: 'blocked', kind: 'auth' })]),
      'attention',
      'sign in',
    ],
    ['input', agentSession([byAgent({ id: '', state: 'blocked' })]), 'attention', 'input'],
    [
      'stopped, which the agent never reported',
      agentSession([], { endedDuring: 'working' }),
      'need-ready',
      'stopped',
    ],
    [
      'error',
      agentSession([byAgent({ id: '', state: 'error', message: 'rate limited' })]),
      'need-ready',
      'error',
    ],
    ['result', agentSession([byAgent({ id: '', state: 'done' })]), 'need-ready', 'result'],
    [
      'claim, never the program’s own words',
      agentSession([claimed({ id: '', state: 'blocked', kind: 'permission', message: 'ok' })]),
      'need-claim',
      'claim',
    ],
    [
      'quiet',
      agentSession([byAgent({ id: '', state: 'working' })], { quietSince }),
      'quiet',
      'no output since 14:32',
    ],
    ['working', agentSession([byAgent({ id: '', state: 'working' })]), 'active', 'working'],
    [
      'working with progress',
      agentSession([byAgent({ id: '', state: 'working', progress: 40 })]),
      'active',
      'working 40%',
    ],
    [
      'a result kept from before the app started',
      agentSession([byAgent({ id: '', state: 'done' })], { status: { kind: 'past' } }),
      'need-ready',
      'result',
    ],
    [
      'a request that was open when the app ended',
      agentSession([], { status: { kind: 'past', lastSeen: 'blocked' } }),
      'need-ready',
      'stopped',
    ],
    [
      'a kept error over a kept claim',
      agentSession([claimed({ id: '', state: 'done' }), byAgent({ id: 'b', state: 'error' })], {
        status: { kind: 'past' },
      }),
      'need-ready',
      'error',
    ],
    ['nothing reported', agentSession([]), 'live', 'running'],
    [
      'an earlier run that left no need, never as running',
      agentSession([], { status: { kind: 'past' } }),
      'idle',
      'from an earlier run',
    ],
    ['idle', agentSession([byAgent({ id: '', state: 'idle', app: 'codex' })]), 'live', 'running'],
    [
      'an unverified working report, which raises nothing',
      agentSession([claimed({ id: '', state: 'working' })]),
      'active',
      'working',
    ],
  ];

  it.each(rows)('reads %s', (_name, session, glyph, text) => {
    expect(sessionLine(session)).toEqual({ glyph, text });
  });

  it('lets the need that presses most speak, then the activity', () => {
    const records = [
      byAgent({ id: '', state: 'working' }),
      byAgent({ id: 'startup/trust', state: 'blocked' }),
      byAgent({ id: 'done', state: 'done' }),
      claimed({ id: '', state: 'done' }),
    ];
    expect(sessionLine(agentSession(records))).toEqual({
      glyph: 'attention',
      text: 'input',
    });
    expect(sessionLine(agentSession(records.slice(2)))).toEqual({
      glyph: 'need-ready',
      text: 'result',
    });
    expect(sessionLine(agentSession(records.slice(3)))).toEqual({
      glyph: 'need-claim',
      text: 'claim',
    });
  });

  it('keeps an agent record and an unverified one with the same id apart', () => {
    const session = agentSession([
      byAgent({ id: '', state: 'blocked', kind: 'permission' }),
      claimed({ id: '', state: 'idle' }),
    ]);
    expect(sessionLine(session)).toEqual({ glyph: 'attention', text: 'approve' });
    const forged = agentSession([
      byAgent({ id: '', state: 'working' }),
      claimed({ id: '', state: 'blocked', kind: 'permission' }),
    ]);
    expect(sessionLine(forged)).toEqual({ glyph: 'need-claim', text: 'claim' });
  });
});

describe('clockTime', () => {
  it('prints local time on 24 hours with two digits', () => {
    expect(clockTime(new Date(2026, 11, 7, 4, 5).getTime())).toBe('04:05');
    expect(clockTime(new Date(2026, 11, 7, 23, 59).getTime())).toBe('23:59');
  });
});

describe('hasScreen', () => {
  it('is false only for a session from an earlier run', () => {
    expect(hasScreen(agentSession([]))).toBe(true);
    expect(
      hasScreen(agentSession([], { status: { kind: 'exited', exitCode: 0, signal: null } })),
    ).toBe(true);
    expect(hasScreen(agentSession([], { status: { kind: 'past' } }))).toBe(false);
  });
});

describe('sessionToShow', () => {
  const past = agentSession([], { id: 'past' as TerminalSessionId, status: { kind: 'past' } });
  const first = agentSession([], { id: 'first' as TerminalSessionId });
  const second = agentSession([], { id: 'second' as TerminalSessionId });

  it('shows the session the workspace last showed, whatever its kind', () => {
    expect(sessionToShow([past, first, second], second.id)).toBe(second);
    expect(sessionToShow([past, first], past.id)).toBe(past);
  });

  it('lands on a terminal before what an earlier run left, once the last one shown is gone', () => {
    expect(sessionToShow([past, first, second], 'closed' as TerminalSessionId)).toBe(first);
    expect(sessionToShow([past, first], undefined)).toBe(first);
  });

  it('shows what an earlier run left when the workspace has no terminal', () => {
    expect(sessionToShow([past], undefined)).toBe(past);
    expect(sessionToShow([], undefined)).toBeUndefined();
  });
});
