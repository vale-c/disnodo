import { describe, expect, it } from 'vitest';
import { environmentNeeds, needKinds, sessionActivity, sessionNeeds, sortNeeds } from './attention';
import type {
  ProgramRecord,
  ReportedProgram,
  TerminalSessionId,
  TerminalSessionInfo,
} from './terminal';
import type { WorkspaceId } from './workspace';

const session = (patch: Partial<TerminalSessionInfo> = {}): TerminalSessionInfo => ({
  id: 'session' as TerminalSessionId,
  workspaceId: 'workspace' as WorkspaceId,
  title: 'zsh',
  cwd: '/',
  size: { cols: 80, rows: 24 },
  status: { kind: 'running', pid: 1 },
  createdAt: 0,
  agent: 'claude',
  programs: [],
  ...patch,
});

const byAgent = (reported: ReportedProgram, since = 0): ProgramRecord => ({
  ...reported,
  source: 'agent',
  since,
  reporter: 'claude',
});
const forged = (reported: ReportedProgram): ProgramRecord => ({
  ...reported,
  source: 'unverified',
  since: 0,
  reporter: 'cat',
});

const kinds = (s: TerminalSessionInfo) => sessionNeeds(s).map((need) => need.kind);

describe('sessionNeeds', () => {
  it('raises a need for each agent report that wants the developer, with the words it gave', () => {
    const needs = sessionNeeds(
      session({
        programs: [
          byAgent({ id: 'a', state: 'blocked', kind: 'permission', message: 'Run rm -rf build?' }),
          byAgent({ id: 'b', state: 'done' }),
          byAgent({ id: 'c', state: 'error', title: 'Turn aborted' }),
          byAgent({ id: 'd', state: 'working' }),
          byAgent({ id: 'e', state: 'idle' }),
        ],
      }),
    );
    expect(needs.map(({ kind, fact }) => [kind, fact])).toEqual([
      ['approve', 'Run rm -rf build?'],
      ['result', 'turn ended'],
      ['error', 'Turn aborted'],
    ]);
    expect(needs.every((need) => need.sessionId === 'session')).toBe(true);
  });

  it('ignores reports from any program other than the agent Disnodo started', () => {
    const programs = (['done', 'error', 'blocked', 'working'] as const).map((state) =>
      forged({ id: '', state }),
    );
    expect(sessionNeeds(session({ programs }))).toEqual([]);
    expect(sessionActivity(session({ programs }))).toEqual({ kind: 'none' });
  });

  it('flags an agent that ended, or was ended by Disnodo, mid-turn', () => {
    expect(kinds(session({ endedDuring: 'working' }))).toEqual(['stopped']);
    expect(kinds(session({ status: { kind: 'past', lastSeen: 'blocked' } }))).toEqual(['stopped']);
    expect(kinds(session({ status: { kind: 'past' } }))).toEqual([]);
  });

  it('raises a changed report, or a reopened run cut short again, under a new key', () => {
    const keyAt = (since: number) =>
      sessionNeeds(session({ programs: [byAgent({ id: '', state: 'done' }, since)] }))[0]?.key;
    expect(keyAt(1)).toBe(keyAt(1));
    expect(keyAt(1)).not.toBe(keyAt(2));

    const pastKey = (startedAt: number) =>
      sessionNeeds(session({ status: { kind: 'past', lastSeen: 'working' }, startedAt }))[0]?.key;
    expect(pastKey(10)).not.toBe(pastKey(20));
  });
});

describe('environmentNeeds', () => {
  const needs = (environment: Parameters<typeof environmentNeeds>[1]) =>
    environmentNeeds('workspace' as WorkspaceId, environment).map((need) => need.kind);

  it('raises a need when the service fails, and none when it exits cleanly or runs', () => {
    expect(needs({ phase: 'exited', since: 0, exit: { code: 1, signal: null } })).toEqual([
      'server',
    ]);
    expect(needs({ phase: 'setup-failed', since: 0, exit: null })).toEqual(['setup']);
    expect(needs({ phase: 'exited', since: 0, exit: { code: 0, signal: null } })).toEqual([]);
    expect(
      needs({ phase: 'running', since: 0, page: { url: 'http://localhost:1/', port: 1 } }),
    ).toEqual([]);
  });
});

describe('sortNeeds', () => {
  it('puts everything blocked on the developer first, keeping arrival order within a kind', () => {
    const need = (kind: 'result' | 'approve' | 'server', fact: string) =>
      ({ kind, fact, since: 0, key: fact }) as const;
    const sorted = sortNeeds([
      need('result', 'r1'),
      need('server', 's'),
      need('approve', 'a1'),
      need('result', 'r2'),
      need('approve', 'a2'),
    ]);
    expect(sorted.map((n) => n.fact).slice(0, 2)).toEqual(['a1', 'a2']);
    expect(sorted.map((n) => needKinds[n.kind].level)).toEqual([
      'blocked',
      'blocked',
      'ready',
      'ready',
      'ready',
    ]);
    expect(sorted.filter((n) => n.kind === 'result').map((n) => n.fact)).toEqual(['r1', 'r2']);
  });
});

describe('sessionActivity', () => {
  it('shows the agent working over waiting, and nothing once the session is not running', () => {
    const programs = [
      byAgent({ id: '', state: 'blocked' }),
      byAgent({ id: 'build', state: 'working', progress: 40 }),
    ];
    expect(sessionActivity(session({ programs }))).toEqual({
      kind: 'working',
      who: 'Claude Code',
      progress: 40,
    });
    expect(sessionActivity(session({ programs: programs.slice(0, 1) }))).toEqual({
      kind: 'waiting',
      who: 'Claude Code',
    });
    expect(
      sessionActivity(session({ programs, status: { kind: 'exited', exitCode: 0, signal: null } })),
    ).toEqual({ kind: 'none' });
    expect(sessionActivity(session({ programs, status: { kind: 'past' } }))).toEqual({
      kind: 'none',
    });
  });
});
