import { describe, expect, it } from 'vitest';
import type { Need } from '@shared/attention';
import type {
  ProgramRecord,
  ReportedProgram,
  TerminalSessionId,
  TerminalSessionInfo,
} from '@shared/terminal';
import type { EnvironmentState, ProjectId, WorkspaceId, WorkspaceInfo } from '@shared/workspace';
import { headOfLine, serviceState, workspaceRow, type WorkspaceRow } from './workspace-row';

const exit = (code: number | null, signal: string | null = null) => ({ code, signal });
const page = { url: 'http://localhost:1/', port: 1 };

describe('serviceState', () => {
  const rows: readonly [EnvironmentState, ReturnType<typeof serviceState>][] = [
    [{ phase: 'idle' }, { glyph: 'idle', text: '' }],
    [
      { phase: 'setting-up', since: 0 },
      { glyph: 'active', text: 'setting up' },
    ],
    [
      { phase: 'setup-failed', since: 0, exit: exit(1) },
      { glyph: 'failure', text: 'setup failed' },
    ],
    [
      { phase: 'setup-failed', since: 0, exit: null },
      { glyph: 'failure', text: 'setup failed' },
    ],
    [
      { phase: 'running', since: 0, page: null },
      { glyph: 'active', text: 'starting' },
    ],
    [
      { phase: 'running', since: 0, page },
      { glyph: 'live', text: 'running' },
    ],
    [{ phase: 'stopping' }, { glyph: 'active', text: 'stopping' }],
    [
      { phase: 'exited', since: 0, exit: exit(0) },
      { glyph: 'idle', text: 'exited' },
    ],
    [
      { phase: 'exited', since: 0, exit: exit(1) },
      { glyph: 'failure', text: 'exit 1' },
    ],
    [
      { phase: 'exited', since: 0, exit: exit(null, 'SIGKILL') },
      { glyph: 'failure', text: 'signal SIGKILL' },
    ],
    [
      { phase: 'port-conflict', since: 0, ports: [1] },
      { glyph: 'failure', text: 'ports in use' },
    ],
    [
      { phase: 'ports-still-bound', since: 0, ports: [1] },
      { glyph: 'failure', text: 'ports held' },
    ],
  ];

  it.each(rows)('reads %j as one glyph and a few words', (environment, expected) => {
    expect(serviceState(environment)).toEqual(expected);
  });
});

const workspace = (patch: Partial<WorkspaceInfo> = {}): WorkspaceInfo => ({
  id: 'w' as WorkspaceId,
  projectId: 'p' as ProjectId,
  name: 'fix-login',
  branch: 'fix-login',
  displayPath: '~/w/fix-login',
  archived: false,
  checkout: { kind: 'ready', branch: 'fix-login' },
  ports: [41000],
  prepared: true,
  environment: { phase: 'idle' },
  ...patch,
});

const session = (patch: Partial<TerminalSessionInfo> = {}): TerminalSessionInfo => ({
  id: 'session' as TerminalSessionId,
  workspaceId: 'w' as WorkspaceId,
  title: 'claude',
  cwd: '/',
  size: { cols: 80, rows: 24 },
  status: { kind: 'running', pid: 1 },
  createdAt: 0,
  programs: [],
  ...patch,
});

const byAgent = (reported: ReportedProgram): ProgramRecord => ({
  ...reported,
  source: 'agent',
  since: 0,
});
const claimed = (reported: ReportedProgram): ProgramRecord => ({
  ...reported,
  source: 'unverified',
  since: 0,
  reporter: 'tail',
});
const agent = (...programs: ProgramRecord[]) => session({ agent: 'claude', programs });

const quietSince = new Date(2026, 11, 7, 14, 32).getTime();
const serving: EnvironmentState = { phase: 'running', since: 0, page };

function summary(row: WorkspaceRow) {
  if (row.kind !== 'usable') return row;
  return {
    lead: `${row.lead.glyph}: ${row.lead.label}`,
    needs: row.needs.map(({ kind }) => kind),
    activity: row.activity.text,
    service: row.serviceText,
  };
}

describe('workspaceRow', () => {
  const needRows: readonly [name: string, session: TerminalSessionInfo, top: Need['kind']][] = [
    ['approve', agent(byAgent({ id: '', state: 'blocked', kind: 'permission' })), 'approve'],
    ['answer', agent(byAgent({ id: '', state: 'blocked', kind: 'question' })), 'answer'],
    ['sign in', agent(byAgent({ id: '', state: 'blocked', kind: 'auth' })), 'sign-in'],
    ['input', agent(byAgent({ id: '', state: 'blocked' })), 'input'],
    ['result', agent(byAgent({ id: '', state: 'done' })), 'result'],
    ['error', agent(byAgent({ id: '', state: 'error' })), 'error'],
    ['stopped', session({ agent: 'claude', endedDuring: 'working' }), 'stopped'],
    ['claim', agent(claimed({ id: '', state: 'blocked', kind: 'permission' })), 'claim'],
  ];

  it.each(needRows)('puts %s first when it is the only need', (_name, own, top) => {
    const row = workspaceRow(workspace({ environment: serving }), [own]);
    expect(row.kind === 'usable' && row.needs.map(({ kind }) => kind)).toEqual([top]);
  });

  it('puts the server need first among the environment needs, and stops printing the service', () => {
    const failed = workspace({ environment: { phase: 'exited', since: 0, exit: exit(1) } });
    expect(summary(workspaceRow(failed, []))).toEqual({
      lead: 'failure: exit 1',
      needs: ['server'],
      activity: '',
      service: '',
    });
    const held = workspace({ environment: { phase: 'ports-still-bound', since: 0, ports: [1] } });
    expect(summary(workspaceRow(held, []))).toMatchObject({ needs: ['server'], service: '' });
    const setup = workspace({ environment: { phase: 'setup-failed', since: 0, exit: exit(1) } });
    expect(summary(workspaceRow(setup, []))).toMatchObject({ needs: ['setup'], service: '' });
  });

  it('orders two needs at once, blocked before ready', () => {
    const own = agent(byAgent({ id: '', state: 'done' }), byAgent({ id: 'x', state: 'blocked' }));
    const row = workspaceRow(
      workspace({ environment: { phase: 'port-conflict', since: 0, ports: [1] } }),
      [own],
    );
    expect(summary(row)).toMatchObject({ needs: ['input', 'server', 'result'] });
  });

  it('keeps four needs at once in the order of kinds, across sessions', () => {
    const first = agent(
      claimed({ id: '', state: 'done' }),
      byAgent({ id: 'a', state: 'done', message: 'shipped' }),
    );
    const second = session({
      id: 'two' as TerminalSessionId,
      agent: 'claude',
      programs: [byAgent({ id: '', state: 'blocked', kind: 'question' })],
    });
    const row = workspaceRow(
      workspace({ environment: { phase: 'setup-failed', since: 0, exit: null } }),
      [first, second],
    );
    expect(row.kind === 'usable' && row.needs.map(({ kind }) => kind)).toEqual([
      'answer',
      'setup',
      'result',
      'claim',
    ]);
  });

  it('says nothing when it is quiet, and names the service by its glyph and words', () => {
    expect(summary(workspaceRow(workspace(), []))).toEqual({
      lead: 'idle: not running',
      needs: [],
      activity: '',
      service: '',
    });
    expect(summary(workspaceRow(workspace({ environment: serving }), []))).toEqual({
      lead: 'live: running',
      needs: [],
      activity: '',
      service: 'running',
    });
    const starting = workspace({ environment: { phase: 'running', since: 0, page: null } });
    expect(summary(workspaceRow(starting, []))).toMatchObject({
      lead: 'active: starting',
      service: 'starting',
    });
  });

  it('shows an agent at work in place of the service, with and without progress', () => {
    const working = workspaceRow(workspace({ environment: serving }), [
      agent(byAgent({ id: '', state: 'working' })),
    ]);
    expect(summary(working)).toEqual({
      lead: 'active: Claude Code working',
      needs: [],
      activity: 'working',
      service: 'running',
    });
    const progress = workspaceRow(workspace(), [
      agent(byAgent({ id: '', state: 'working', progress: 40 })),
    ]);
    expect(summary(progress)).toMatchObject({ activity: 'working 40%' });
  });

  it('marks work as what a program said, and silence as what Disnodo saw', () => {
    const source = (...sessions: TerminalSessionInfo[]) => {
      const row = workspaceRow(workspace(), sessions);
      return row.kind === 'usable' && row.activity.source;
    };
    expect(source(agent(byAgent({ id: '', state: 'working' })))).toBe('reported');
    expect(source(session({ programs: [claimed({ id: '', state: 'working' })] }))).toBe('reported');
    expect(source({ ...agent(byAgent({ id: '', state: 'working' })), quietSince })).toBe(
      'observed',
    );
  });

  it('shows a program that went quiet before one that works', () => {
    const quiet = session({
      id: 'q' as TerminalSessionId,
      agent: 'claude',
      programs: [byAgent({ id: '', state: 'working' })],
      quietSince,
    });
    const row = workspaceRow(workspace(), [agent(byAgent({ id: '', state: 'working' })), quiet]);
    expect(summary(row)).toMatchObject({
      lead: 'quiet: Claude Code quiet',
      activity: 'no output since 14:32',
    });
  });

  it('shows an agent that waits, with its request', () => {
    const row = workspaceRow(workspace(), [
      agent(byAgent({ id: '', state: 'blocked', kind: 'permission' })),
    ]);
    expect(summary(row)).toEqual({
      lead: 'paused: Claude Code waiting',
      needs: ['approve'],
      activity: '',
      service: '',
    });
  });

  it('quotes a program that is not the agent, so no name it takes reads as the agent at work', () => {
    const posing = session({
      programs: [{ ...claimed({ id: '', state: 'working', app: 'Codex' }), reporter: 'Codex' }],
    });
    expect(summary(workspaceRow(workspace(), [posing]))).toMatchObject({
      lead: 'active: Codex says "working"',
    });
    expect(summary(workspaceRow(workspace(), [{ ...posing, quietSince }]))).toMatchObject({
      lead: 'quiet: Codex says "working", quiet',
    });
    const real = session({ agent: 'codex', programs: [byAgent({ id: '', state: 'working' })] });
    expect(summary(workspaceRow(workspace(), [real]))).toMatchObject({
      lead: 'active: Codex working',
    });
  });

  it('carries the fact and the session of the top need', () => {
    const own = agent(byAgent({ id: '', state: 'blocked', kind: 'permission', message: 'run rm' }));
    const row = workspaceRow(workspace(), [own]);
    expect(row.kind === 'usable' && row.needs[0]).toEqual({
      kind: 'approve',
      fact: 'run rm',
      sessionId: own.id,
      since: 0,
      key: 'session/record/agent//0',
    });
  });

  it('keeps the archived, missing, interrupted and unchecked rows apart', () => {
    expect(workspaceRow(workspace({ archived: true }), [agent()])).toEqual({ kind: 'archived' });
    expect(workspaceRow(workspace({ checkout: { kind: 'missing' } }), [])).toEqual({
      kind: 'unavailable',
      text: 'missing',
    });
    expect(workspaceRow(workspace({ checkout: { kind: 'incomplete' } }), [])).toEqual({
      kind: 'unavailable',
      text: 'interrupted',
    });
    expect(workspaceRow(workspace({ checkout: { kind: 'unknown' } }), [])).toEqual({
      kind: 'unavailable',
      text: '',
    });
  });

  it('reads a missing checkout as missing even while a session needs the user', () => {
    const row = workspaceRow(workspace({ checkout: { kind: 'missing' } }), [
      agent(byAgent({ id: '', state: 'blocked' })),
    ]);
    expect(row.kind).toBe('unavailable');
  });
});

describe('headOfLine', () => {
  const id = (name: string) => name as WorkspaceId;
  const blocked = workspaceRow(workspace(), [
    agent(byAgent({ id: '', state: 'blocked', kind: 'permission' })),
  ]);
  const ready = workspaceRow(workspace(), [agent(byAgent({ id: '', state: 'done' }))]);

  it('leads with the first blocked row when two are blocked', () => {
    const rows = [
      { id: id('one'), row: blocked },
      { id: id('two'), row: blocked },
    ];
    expect(headOfLine(rows)).toBe('one');
  });

  it('skips a ready row that comes before a blocked one', () => {
    const rows = [
      { id: id('one'), row: ready },
      { id: id('two'), row: blocked },
    ];
    expect(headOfLine(rows)).toBe('two');
  });

  it('leads with nothing when no row is blocked', () => {
    const rows = [
      { id: id('one'), row: ready },
      { id: id('two'), row: { kind: 'archived' } as const },
      { id: id('three'), row: { kind: 'unavailable', text: 'missing' } as const },
    ];
    expect(headOfLine(rows)).toBeUndefined();
    expect(headOfLine([])).toBeUndefined();
  });
});
