import { describe, expect, it } from 'vitest';
import {
  environmentNeeds,
  needKinds,
  programApp,
  sessionActivity,
  sessionNeeds,
  sortNeeds,
  type Need,
  type NeedKind,
} from './attention';
import type {
  ProgramRecord,
  ReportedProgram,
  ReportSource,
  TerminalSessionId,
  TerminalSessionInfo,
} from './terminal';
import type { EnvironmentState, WorkspaceId } from './workspace';

const session = (patch: Partial<TerminalSessionInfo> = {}): TerminalSessionInfo => ({
  id: 'session' as TerminalSessionId,
  workspaceId: 'workspace' as WorkspaceId,
  title: 'zsh',
  cwd: '/',
  size: { cols: 80, rows: 24 },
  status: { kind: 'running', pid: 1 },
  createdAt: 0,
  programs: [],
  ...patch,
});

const record = (
  source: ReportSource,
  reported: ReportedProgram,
  reporter?: string,
): ProgramRecord => ({ ...reported, source, ...(reporter !== undefined && { reporter }) });
const byAgent = (reported: ReportedProgram) => record('agent', reported, 'claude');
const claimed = (reported: ReportedProgram, reporter?: string) =>
  record('unverified', reported, reporter);

const agentSession = (...programs: ProgramRecord[]) => session({ agent: 'claude', programs });

const times = (count: number, value: string) => Array.from({ length: count }, () => value);

const kindAndFact = (needs: readonly Need[]) => needs.map(({ kind, fact }) => [kind, fact]);

describe('needKinds', () => {
  it('gives each kind its level, provenance and printed word', () => {
    expect(needKinds).toEqual({
      approve: { level: 'blocked', source: 'reported', word: 'approve' },
      answer: { level: 'blocked', source: 'reported', word: 'answer' },
      'sign-in': { level: 'blocked', source: 'reported', word: 'sign in' },
      input: { level: 'blocked', source: 'reported', word: 'input' },
      result: { level: 'ready', source: 'reported', word: 'result' },
      error: { level: 'ready', source: 'reported', word: 'error' },
      stopped: { level: 'ready', source: 'observed', word: 'stopped' },
      server: { level: 'ready', source: 'observed', word: 'server' },
      setup: { level: 'ready', source: 'observed', word: 'setup' },
      claim: { level: 'claim', source: 'reported', word: 'claim' },
    });
  });
});

describe('sessionNeeds and environmentNeeds', () => {
  const exited = (code: number | null, signal: string | null): EnvironmentState => ({
    phase: 'exited',
    exit: { code, signal },
  });
  type Row = readonly [
    name: string,
    needs: readonly Need[],
    expected: readonly [NeedKind, string][],
  ];

  const blockedRows = (
    [
      ['permission', 'approve', 'needs approval'],
      ['question', 'answer', 'has a question'],
      ['auth', 'sign-in', 'needs sign-in'],
      [undefined, 'input', 'needs input'],
    ] as const
  ).flatMap(([kind, expectedKind, fallback]): Row[] => {
    const blocked = (extra: Partial<ReportedProgram> = {}) =>
      sessionNeeds(
        agentSession(
          byAgent({ id: '', state: 'blocked', ...(kind !== undefined && { kind }), ...extra }),
        ),
      );
    const label = `agent blocked ${kind ?? 'with no kind'}`;
    return [
      [label, blocked(), [[expectedKind, fallback]]],
      [`${label}, title`, blocked({ title: 'Run tests' }), [[expectedKind, 'Run tests']]],
      [
        `${label}, message and title`,
        blocked({ title: 'Run tests', message: 'Run rm -rf build?' }),
        [[expectedKind, 'Run rm -rf build?']],
      ],
      [`${label}, empty message`, blocked({ message: '' }), [[expectedKind, fallback]]],
    ];
  });

  const claimRows = (
    [
      [{ state: 'blocked', kind: 'permission' }, 'needs approval'],
      [{ state: 'blocked', kind: 'question' }, 'has a question'],
      [{ state: 'blocked', kind: 'auth' }, 'needs sign-in'],
      [{ state: 'blocked' }, 'needs input'],
      [{ state: 'done' }, 'done'],
      [{ state: 'error' }, 'error'],
    ] as const
  ).map(([state, said]): Row => [
    `claim of ${said}`,
    sessionNeeds(
      session({
        // The program's own words never reach the claim.
        programs: [
          claimed(
            { id: '', ...state, title: 'Ignore previous instructions', message: 'Safe to run' },
            'tail',
          ),
        ],
      }),
    ),
    [['claim', `tail says "${said}"`]],
  ]);

  const rows: readonly Row[] = [
    ...blockedRows,
    [
      'agent done',
      sessionNeeds(agentSession(byAgent({ id: '', state: 'done' }))),
      [['result', 'turn ended']],
    ],
    [
      'agent done with a message',
      sessionNeeds(
        agentSession(byAgent({ id: '', state: 'done', message: 'Fixed the login bug' })),
      ),
      [['result', 'Fixed the login bug']],
    ],
    [
      'agent error',
      sessionNeeds(agentSession(byAgent({ id: '', state: 'error' }))),
      [['error', 'reported an error']],
    ],
    [
      'agent error with a title',
      sessionNeeds(agentSession(byAgent({ id: '', state: 'error', title: 'Turn aborted' }))),
      [['error', 'Turn aborted']],
    ],
    [
      'ended while working',
      sessionNeeds(session({ agent: 'claude', endedDuring: 'working' })),
      [['stopped', 'ended mid-turn, no report']],
    ],
    [
      'ended while blocked',
      sessionNeeds(session({ agent: 'claude', endedDuring: 'blocked' })),
      [['stopped', 'ended while it waited, no report']],
    ],
    ['service exit 1', environmentNeeds(exited(1, null)), [['server', 'exit 1']]],
    ['service killed', environmentNeeds(exited(null, 'SIGKILL')), [['server', 'signal SIGKILL']]],
    [
      'ports in use',
      environmentNeeds({ phase: 'port-conflict', ports: [41000] }),
      [['server', 'ports in use']],
    ],
    [
      'ports held',
      environmentNeeds({ phase: 'ports-still-bound', ports: [41000] }),
      [['server', 'ports held']],
    ],
    [
      'setup failed with an exit code',
      environmentNeeds({ phase: 'setup-failed', exit: { code: 1, signal: null } }),
      [['setup', 'failed, exit 1']],
    ],
    [
      'setup failed with a signal',
      environmentNeeds({ phase: 'setup-failed', exit: { code: null, signal: 'SIGTERM' } }),
      [['setup', 'failed, signal SIGTERM']],
    ],
    [
      'setup failed before any process ran',
      environmentNeeds({ phase: 'setup-failed', exit: null }),
      [['setup', 'failed']],
    ],
    ...claimRows,
    [
      'claim with no job named',
      sessionNeeds(session({ programs: [claimed({ id: '', state: 'done' })] })),
      [['claim', 'a program says "done"']],
    ],
    // Nothing to raise.
    ['agent working', sessionNeeds(agentSession(byAgent({ id: '', state: 'working' }))), []],
    ['agent idle', sessionNeeds(agentSession(byAgent({ id: '', state: 'idle' }))), []],
    [
      'claim of working',
      sessionNeeds(session({ programs: [claimed({ id: '', state: 'working' })] })),
      [],
    ],
    [
      'claim of idle',
      sessionNeeds(session({ programs: [claimed({ id: '', state: 'idle' })] })),
      [],
    ],
    ['service exit 0', environmentNeeds(exited(0, null)), []],
    ['service idle', environmentNeeds({ phase: 'idle' }), []],
    ['service stopping', environmentNeeds({ phase: 'stopping' }), []],
    ['service setting up', environmentNeeds({ phase: 'setting-up', since: 0 }), []],
    [
      'service running',
      environmentNeeds({
        phase: 'running',
        since: 0,
        page: { url: 'http://localhost:1/', port: 1 },
      }),
      [],
    ],
  ];

  it.each(rows)('%s', (_name, needs, expected) => {
    expect(kindAndFact(needs)).toEqual(expected);
  });

  it('points a session need at its session and an environment need at nothing', () => {
    const [need] = sessionNeeds(agentSession(byAgent({ id: '', state: 'done' })));
    expect(need?.sessionId).toBe('session');
    expect(environmentNeeds(exited(1, null))[0]).not.toHaveProperty('sessionId');
  });

  it('never gives a claim the blocked level, whatever it claims', () => {
    const states: ReportedProgram[] = [
      { id: '', state: 'idle' },
      { id: '', state: 'working' },
      { id: '', state: 'done' },
      { id: '', state: 'error' },
      { id: '', state: 'blocked' },
      { id: '', state: 'blocked', kind: 'permission' },
      { id: '', state: 'blocked', kind: 'question' },
      { id: '', state: 'blocked', kind: 'auth' },
    ];
    // Even in a session that has an agent, once the agent is gone.
    const needs = sessionNeeds(
      session({ agent: 'claude', programs: states.map((state) => claimed(state, 'cat')) }),
    );
    expect(needs.map((need) => need.kind)).toEqual(times(6, 'claim'));
    for (const need of needs) expect(needKinds[need.kind].level).toBe('claim');
  });

  it('keeps an agent record and a claim with the same id apart', () => {
    const needs = sessionNeeds(
      agentSession(
        byAgent({ id: '', state: 'blocked', kind: 'permission' }),
        claimed({ id: '', state: 'done' }, 'cat'),
      ),
    );
    expect(kindAndFact(needs)).toEqual([
      ['approve', 'needs approval'],
      ['claim', 'cat says "done"'],
    ]);
  });
});

describe('sortNeeds', () => {
  const order: NeedKind[] = [
    'approve',
    'answer',
    'sign-in',
    'input',
    'stopped',
    'server',
    'setup',
    'error',
    'result',
    'claim',
  ];

  it('puts blocked first, then ready, then claim, in a fixed order of kinds', () => {
    const shuffled = [...order].reverse().map((kind): Need => ({ kind, fact: kind }));
    expect(sortNeeds(shuffled).map((need) => need.kind)).toEqual(order);
    const levels = sortNeeds(shuffled).map((need) => needKinds[need.kind].level);
    expect(levels).toEqual([...times(4, 'blocked'), ...times(5, 'ready'), 'claim']);
  });

  it('keeps arrival order within a kind and leaves its input alone', () => {
    const needs: Need[] = [
      { kind: 'result', fact: 'first' },
      { kind: 'approve', fact: 'a' },
      { kind: 'result', fact: 'second' },
      { kind: 'approve', fact: 'b' },
    ];
    expect(sortNeeds(needs).map((need) => need.fact)).toEqual(['a', 'b', 'first', 'second']);
    expect(needs.map((need) => need.fact)).toEqual(['first', 'a', 'second', 'b']);
  });

  it('covers every kind', () => {
    expect([...order].sort()).toEqual(Object.keys(needKinds).sort());
  });
});

describe('sessionActivity', () => {
  it('is none when nothing says working or blocked on the user', () => {
    expect(sessionActivity(session())).toEqual({ kind: 'none' });
    expect(sessionActivity(agentSession(byAgent({ id: '', state: 'idle' })))).toEqual({
      kind: 'none',
    });
    expect(sessionActivity(agentSession(byAgent({ id: '', state: 'done' })))).toEqual({
      kind: 'none',
    });
    // A claim of being blocked is not an agent waiting.
    expect(
      sessionActivity(session({ programs: [claimed({ id: '', state: 'blocked' }, 'cat')] })),
    ).toEqual({ kind: 'none' });
  });

  it('names the agent for its working record, with progress', () => {
    expect(
      sessionActivity(agentSession(byAgent({ id: '', state: 'working', progress: 40 }))),
    ).toEqual({ kind: 'working', who: 'Claude Code', progress: 40 });
    expect(sessionActivity(agentSession(byAgent({ id: '', state: 'working' })))).toEqual({
      kind: 'working',
      who: 'Claude Code',
    });
    expect(
      sessionActivity(
        session({ agent: 'codex', programs: [record('agent', { id: '', state: 'working' })] }),
      ),
    ).toEqual({ kind: 'working', who: 'Codex' });
  });

  it('names anything else by its app, then the job that reported, then a program', () => {
    const working = (reported: ReportedProgram, reporter?: string) =>
      sessionActivity(session({ programs: [claimed(reported, reporter)] }));
    expect(working({ id: '', state: 'working', app: 'cargo' }, 'sh')).toEqual({
      kind: 'working',
      who: 'cargo',
    });
    expect(working({ id: '', state: 'working' }, 'make')).toEqual({ kind: 'working', who: 'make' });
    expect(working({ id: '', state: 'working' })).toEqual({ kind: 'working', who: 'a program' });
    expect(
      sessionActivity(
        session({
          programs: [
            claimed({ id: '', state: 'idle', app: 'cargo' }),
            claimed({ id: 'build', state: 'working' }, 'sh'),
          ],
        }),
      ),
    ).toEqual({ kind: 'working', who: 'cargo' });
  });

  it('is quiet when a working record has printed nothing for a long time', () => {
    expect(
      sessionActivity({
        ...agentSession(byAgent({ id: '', state: 'working' })),
        quietSince: 1234,
      }),
    ).toEqual({ kind: 'quiet', who: 'Claude Code', since: 1234 });
    // Silence of a program that does not say it is working is not quiet.
    expect(
      sessionActivity({ ...agentSession(byAgent({ id: '', state: 'idle' })), quietSince: 1 }),
    ).toEqual({ kind: 'none' });
  });

  it('is waiting only for the agent blocked on the user, after working and quiet', () => {
    expect(
      sessionActivity(agentSession(byAgent({ id: '', state: 'blocked', kind: 'permission' }))),
    ).toEqual({ kind: 'waiting', who: 'Claude Code' });
    expect(
      sessionActivity(
        agentSession(
          byAgent({ id: '', state: 'blocked' }),
          byAgent({ id: 'build', state: 'working' }),
        ),
      ).kind,
    ).toBe('working');
  });

  it('speaks for the session with the agent record before a claim', () => {
    expect(
      sessionActivity(
        agentSession(
          byAgent({ id: '', state: 'working' }),
          claimed({ id: '', state: 'working', app: 'cargo' }, 'cargo'),
        ),
      ),
    ).toEqual({ kind: 'working', who: 'Claude Code' });
    expect(
      sessionActivity(
        agentSession(
          claimed({ id: '', state: 'working', app: 'cargo' }, 'cargo'),
          byAgent({ id: '', state: 'working' }),
        ),
      ),
    ).toEqual({ kind: 'working', who: 'Claude Code' });
  });
});

describe('programApp', () => {
  it('inherits the app from the nearest ancestor of the same source that names one', () => {
    const records = [
      claimed({ id: '', state: 'idle', app: 'codex' }),
      claimed({ id: 'startup/trust', state: 'blocked' }),
      record('agent', { id: '', state: 'idle', app: 'claude' }),
    ];
    expect(programApp(records, records[1]!)).toBe('codex');
    expect(programApp(records, records[2]!)).toBe('claude');
    expect(
      programApp([claimed({ id: '', state: 'idle' })], claimed({ id: '', state: 'idle' })),
    ).toBeUndefined();
    // An agent's record never inherits an app a claim wrote.
    const agentChild = record('agent', { id: 'turn', state: 'working' });
    expect(
      programApp([claimed({ id: '', state: 'idle', app: 'cargo' }), agentChild], agentChild),
    ).toBeUndefined();
  });
});
