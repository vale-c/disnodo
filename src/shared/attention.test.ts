import { describe, expect, it } from 'vitest';
import {
  environmentNeeds,
  needKinds,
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
): ProgramRecord => ({
  ...reported,
  source,
  since: 0,
  ...(reporter !== undefined && { reporter }),
});
const byAgent = (reported: ReportedProgram) => record('agent', reported, 'claude');
const claimed = (reported: ReportedProgram, reporter?: string) =>
  record('unverified', reported, reporter);

const agentSession = (...programs: ProgramRecord[]) => session({ agent: 'claude', programs });

const times = (count: number, value: string) => Array.from({ length: count }, () => value);

const workspaceId = 'workspace' as WorkspaceId;
const needsOf = (environment: EnvironmentState) => environmentNeeds(workspaceId, environment);
const need = (kind: NeedKind, fact: string): Need => ({ kind, fact, since: 0, key: fact });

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
    since: 0,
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
    ['service exit 1', needsOf(exited(1, null)), [['server', 'exit 1']]],
    ['service killed', needsOf(exited(null, 'SIGKILL')), [['server', 'signal SIGKILL']]],
    [
      'ports in use',
      needsOf({ phase: 'port-conflict', since: 0, ports: [41000] }),
      [['server', 'ports in use']],
    ],
    [
      'ports held',
      needsOf({ phase: 'ports-still-bound', since: 0, ports: [41000] }),
      [['server', 'ports held']],
    ],
    [
      'setup failed with an exit code',
      needsOf({ phase: 'setup-failed', since: 0, exit: { code: 1, signal: null } }),
      [['setup', 'failed, exit 1']],
    ],
    [
      'setup failed with a signal',
      needsOf({ phase: 'setup-failed', since: 0, exit: { code: null, signal: 'SIGTERM' } }),
      [['setup', 'failed, signal SIGTERM']],
    ],
    [
      'setup failed before any process ran',
      needsOf({ phase: 'setup-failed', since: 0, exit: null }),
      [['setup', 'failed']],
    ],
    ...claimRows,
    [
      'claim with no job named',
      sessionNeeds(session({ programs: [claimed({ id: '', state: 'done' })] })),
      [['claim', 'a program says "done"']],
    ],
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
    ['service exit 0', needsOf(exited(0, null)), []],
    ['service idle', needsOf({ phase: 'idle' }), []],
    ['service stopping', needsOf({ phase: 'stopping' }), []],
    ['service setting up', needsOf({ phase: 'setting-up', since: 0 }), []],
    [
      'service running',
      needsOf({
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
    expect(needsOf(exited(1, null))[0]).not.toHaveProperty('sessionId');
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

describe('a need names when it arose and which request it is', () => {
  const stamped = (reported: ReportedProgram, since: number, source: ReportSource = 'agent') => ({
    ...record(source, reported, 'claude'),
    since,
  });

  it('takes a record need from its record, keyed by session, source, id and stamp', () => {
    const needs = sessionNeeds(
      session({
        agent: 'claude',
        programs: [
          stamped({ id: '', state: 'blocked', kind: 'permission' }, 40),
          stamped({ id: 'a/b', state: 'done' }, 50),
          stamped({ id: '', state: 'done' }, 60, 'unverified'),
        ],
      }),
    );
    expect(needs.map(({ since, key }) => ({ since, key }))).toEqual([
      { since: 40, key: 'session/record/agent//40' },
      { since: 50, key: 'session/record/agent/a/b/50' },
      { since: 60, key: 'session/record/unverified//60' },
    ]);
  });

  it('gives a record that is replaced another key', () => {
    const keyAt = (since: number) =>
      sessionNeeds(agentSession(stamped({ id: '', state: 'done' }, since)))[0]?.key;
    expect(keyAt(1)).not.toBe(keyAt(2));
    expect(keyAt(1)).toBe(keyAt(1));
  });

  it('dates an observed end by its stamp, or by the session when it has none', () => {
    const [seen] = sessionNeeds(session({ endedDuring: 'working', endedAt: 700, createdAt: 5 }));
    expect([seen?.since, seen?.key]).toEqual([700, 'session/ended/700']);
    const [unstamped] = sessionNeeds(session({ endedDuring: 'working', createdAt: 5 }));
    expect([unstamped?.since, unstamped?.key]).toEqual([5, 'session/ended/5']);
  });

  it('dates what a past session was doing by the session, under one key', () => {
    const [need] = sessionNeeds(
      session({ status: { kind: 'past', lastSeen: 'working' }, createdAt: 9 }),
    );
    expect([need?.since, need?.key]).toEqual([9, 'session/last-seen']);
  });

  it('keys an environment need by workspace, phase and when the phase began', () => {
    const phases: readonly [EnvironmentState, string][] = [
      [{ phase: 'setup-failed', since: 11, exit: null }, 'setup-failed/11'],
      [{ phase: 'exited', since: 12, exit: { code: 1, signal: null } }, 'exited/12'],
      [{ phase: 'port-conflict', since: 13, ports: [1] }, 'port-conflict/13'],
      [{ phase: 'ports-still-bound', since: 14, ports: [1] }, 'ports-still-bound/14'],
    ];
    for (const [environment, tail] of phases) {
      const [need] = needsOf(environment);
      expect([need?.since, need?.key]).toEqual([
        Number(tail.split('/')[1]),
        `workspace/environment/${tail}`,
      ]);
    }
  });

  it('keeps the workspaces apart', () => {
    const environment: EnvironmentState = { phase: 'port-conflict', since: 3, ports: [1] };
    expect(environmentNeeds('a' as WorkspaceId, environment)[0]?.key).not.toBe(
      environmentNeeds('b' as WorkspaceId, environment)[0]?.key,
    );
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
    const shuffled = [...order].reverse().map((kind) => need(kind, kind));
    expect(sortNeeds(shuffled).map((need) => need.kind)).toEqual(order);
    const levels = sortNeeds(shuffled).map((need) => needKinds[need.kind].level);
    expect(levels).toEqual([...times(4, 'blocked'), ...times(5, 'ready'), 'claim']);
  });

  it('keeps arrival order within a kind and leaves its input alone', () => {
    const needs: Need[] = [
      need('result', 'first'),
      need('approve', 'a'),
      need('result', 'second'),
      need('approve', 'b'),
    ];
    expect(sortNeeds(needs).map((need) => need.fact)).toEqual(['a', 'b', 'first', 'second']);
    expect(needs.map((need) => need.fact)).toEqual(['first', 'a', 'second', 'b']);
  });

  it('covers every kind', () => {
    expect([...order].sort()).toEqual(Object.keys(needKinds).sort());
  });
});

describe('a session from an earlier run', () => {
  const past = (patch: Partial<TerminalSessionInfo> = {}) =>
    session({ agent: 'claude', status: { kind: 'past' }, ...patch });

  it('names what it left, with the text it kept', () => {
    expect(
      kindAndFact(
        sessionNeeds(
          past({ programs: [byAgent({ id: '', state: 'done', message: 'Rebased onto main' })] }),
        ),
      ),
    ).toEqual([['result', 'Rebased onto main']]);
  });

  it('says an agent that was working or waiting was not seen to end', () => {
    expect(
      kindAndFact(sessionNeeds(past({ status: { kind: 'past', lastSeen: 'working' } }))),
    ).toEqual([['stopped', 'was mid-turn when Disnodo ended']]);
    expect(
      kindAndFact(sessionNeeds(past({ status: { kind: 'past', lastSeen: 'blocked' } }))),
    ).toEqual([['stopped', 'was waiting when Disnodo ended']]);
  });

  it('keeps the words for an end that was observed', () => {
    expect(kindAndFact(sessionNeeds(past({ endedDuring: 'blocked' })))).toEqual([
      ['stopped', 'ended while it waited, no report'],
    ]);
  });

  it('is never working or waiting, whatever its records say', () => {
    expect(
      sessionActivity(
        past({
          programs: [byAgent({ id: '', state: 'working' }), byAgent({ id: 'x', state: 'blocked' })],
        }),
      ),
    ).toEqual({ kind: 'none' });
    expect(sessionActivity(past({ status: { kind: 'past', lastSeen: 'working' } }))).toEqual({
      kind: 'none',
    });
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
    expect(
      sessionActivity(session({ programs: [claimed({ id: '', state: 'blocked' }, 'cat')] })),
    ).toEqual({ kind: 'none' });
  });

  it('names the agent for its working record, with progress', () => {
    expect(
      sessionActivity(agentSession(byAgent({ id: '', state: 'working', progress: 40 }))),
    ).toEqual({ kind: 'working', who: 'Claude Code', source: 'agent', progress: 40 });
    expect(sessionActivity(agentSession(byAgent({ id: '', state: 'working' })))).toEqual({
      kind: 'working',
      who: 'Claude Code',
      source: 'agent',
    });
    expect(
      sessionActivity(
        session({ agent: 'codex', programs: [record('agent', { id: '', state: 'working' })] }),
      ),
    ).toEqual({ kind: 'working', who: 'Codex', source: 'agent' });
  });

  it('names anything else by the job Disnodo saw, never by the app it reports', () => {
    const working = (reported: ReportedProgram, reporter?: string) =>
      sessionActivity(session({ programs: [claimed(reported, reporter)] }));
    expect(working({ id: '', state: 'working', app: 'Codex' }, 'sh')).toEqual({
      kind: 'working',
      who: 'sh',
      source: 'unverified',
    });
    expect(working({ id: '', state: 'working', app: 'claude' })).toEqual({
      kind: 'working',
      who: 'a program',
      source: 'unverified',
    });
    // In a session Disnodo started as an agent too, once its reports are no longer the agent's.
    expect(
      sessionActivity(agentSession(claimed({ id: '', state: 'working', app: 'claude' }, 'node'))),
    ).toEqual({ kind: 'working', who: 'node', source: 'unverified' });
  });

  it('is none once the terminal process has exited, whatever its records say', () => {
    expect(
      sessionActivity({
        ...agentSession(
          byAgent({ id: '', state: 'working' }),
          byAgent({ id: 'a', state: 'blocked' }),
        ),
        status: { kind: 'exited', exitCode: 0, signal: null },
        quietSince: 1234,
      }),
    ).toEqual({ kind: 'none' });
    expect(
      sessionActivity(
        session({
          programs: [claimed({ id: '', state: 'working' }, 'node')],
          status: { kind: 'exited', exitCode: 0, signal: 9 },
          quietSince: 1234,
        }),
      ),
    ).toEqual({ kind: 'none' });
  });

  it('is quiet when a working record has printed nothing for a long time', () => {
    expect(
      sessionActivity({
        ...agentSession(byAgent({ id: '', state: 'working' })),
        quietSince: 1234,
      }),
    ).toEqual({ kind: 'quiet', who: 'Claude Code', source: 'agent', since: 1234 });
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
    ).toEqual({ kind: 'working', who: 'Claude Code', source: 'agent' });
    expect(
      sessionActivity(
        agentSession(
          claimed({ id: '', state: 'working', app: 'cargo' }, 'cargo'),
          byAgent({ id: '', state: 'working' }),
        ),
      ),
    ).toEqual({ kind: 'working', who: 'Claude Code', source: 'agent' });
  });
});
