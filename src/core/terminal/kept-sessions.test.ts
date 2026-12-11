import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type {
  ProgramRecord,
  ReportedProgram,
  ReportSource,
  TerminalSessionId,
  TerminalSessionInfo,
} from '@shared/terminal';
import { canResume } from '@shared/agents';
import type { ProjectId, WorkspaceId } from '@shared/workspace';
import { Catalog } from '../workspace/catalog';
import { openDatabase } from '../storage/database';
import { KeptSessions, remainsOf, remainsSignature, type PastSessionInfo } from './kept-sessions';

const workspaceId = 'w1' as WorkspaceId;

const live = (patch: Partial<TerminalSessionInfo> = {}): TerminalSessionInfo => ({
  id: 's1' as TerminalSessionId,
  workspaceId,
  title: 'Claude Code',
  cwd: '/repo/one',
  size: { cols: 80, rows: 24 },
  status: { kind: 'running', pid: 7 },
  createdAt: 10,
  programs: [],
  ...patch,
});

const record = (source: ReportSource, reported: ReportedProgram): ProgramRecord => ({
  ...reported,
  source,
  since: 0,
  ...(source === 'unverified' && { reporter: 'cat' }),
});
const byAgent = (reported: ReportedProgram) => record('agent', reported);
const claimed = (reported: ReportedProgram) => record('unverified', reported);

describe('remainsOf', () => {
  it('keeps results and errors, with their text, when each arose and when an end was seen', () => {
    const programs = [
      { ...byAgent({ id: '', state: 'done', message: 'Rebased onto main' }), since: 55 },
      byAgent({ id: 'lint', state: 'error', title: 'Lint failed' }),
    ];
    expect(
      remainsOf(live({ agent: 'antigravity', programs, endedDuring: 'blocked', endedAt: 99 })),
    ).toEqual({
      id: 's1',
      workspaceId,
      title: 'Claude Code',
      cwd: '/repo/one',
      size: { cols: 80, rows: 24 },
      status: { kind: 'past' },
      createdAt: 10,
      agent: 'antigravity',
      endedDuring: 'blocked',
      endedAt: 99,
      programs,
    });
  });

  it('keeps a session its agent can resume, with the id it resumes by', () => {
    const resumable = remainsOf(live({ agent: 'claude', resumeId: 'abc' }));
    expect(resumable).toMatchObject({ agent: 'claude', resumeId: 'abc', programs: [] });
    expect(remainsOf(live({ agent: 'codex' }))).toBeUndefined();
    expect(remainsOf(live({ agent: 'codex', resumeId: 'abc' }))).toMatchObject({
      agent: 'codex',
      resumeId: 'abc',
    });
  });

  it('leaves nothing for an idle or plain session', () => {
    expect(remainsOf(live({ agent: 'antigravity' }))).toBeUndefined();
    expect(remainsOf(live({ programs: [byAgent({ id: '', state: 'idle' })] }))).toBeUndefined();
    const shell: TerminalSessionInfo = {
      id: 's2' as TerminalSessionId,
      workspaceId,
      title: 'zsh',
      cwd: '/repo/one',
      size: { cols: 80, rows: 24 },
      status: { kind: 'running', pid: 8 },
      createdAt: 11,
      programs: [],
    };
    expect(remainsOf(shell)).toBeUndefined();
  });

  it('says what an agent was doing when it has not finished, and keeps what it had finished', () => {
    for (const state of ['working', 'blocked'] as const) {
      expect(
        remainsOf(
          live({ programs: [byAgent({ id: 'old', state: 'done' }), byAgent({ id: '', state })] }),
        ),
      ).toMatchObject({
        status: { kind: 'past', lastSeen: state },
        programs: [{ id: 'old', state: 'done' }],
      });
    }
  });

  it('keeps an observed end as it is and gives no `lastSeen`', () => {
    expect(remainsOf(live({ endedDuring: 'working' }))).toMatchObject({
      status: { kind: 'past' },
      endedDuring: 'working',
    });
    const both = remainsOf(
      live({ endedDuring: 'blocked', programs: [byAgent({ id: '', state: 'working' })] }),
    );
    expect(both?.status).toEqual({ kind: 'past' });
  });

  it('keeps claims that are done or error, and not unverified work or waiting', () => {
    expect(
      remainsOf(
        live({
          programs: [claimed({ id: 'a', state: 'done' }), claimed({ id: 'b', state: 'error' })],
        }),
      )?.programs.map(({ id }) => id),
    ).toEqual(['a', 'b']);
    expect(
      remainsOf(
        live({
          programs: [claimed({ id: '', state: 'working' }), claimed({ id: 'b', state: 'blocked' })],
        }),
      ),
    ).toBeUndefined();
  });

  it('changes its signature for records, an observed end and `lastSeen` only', () => {
    const base = live({ programs: [byAgent({ id: '', state: 'done' })] });
    const signature = (info: TerminalSessionInfo) => remainsSignature(remainsOf(info)!);
    expect(signature({ ...base, title: 'renamed', size: { cols: 9, rows: 9 } })).toBe(
      signature(base),
    );
    expect(signature({ ...base, programs: [byAgent({ id: '', state: 'error' })] })).not.toBe(
      signature(base),
    );
    expect(signature({ ...base, endedDuring: 'working' })).not.toBe(signature(base));
    expect(
      signature({ ...base, programs: [...base.programs, byAgent({ id: 'x', state: 'working' })] }),
    ).not.toBe(signature(base));
  });
});

describe('KeptSessions', () => {
  const opened: DatabaseSync[] = [];
  afterEach(() => {
    vi.restoreAllMocks();
    for (const db of opened.splice(0)) db.close();
  });

  function setUp(): { db: DatabaseSync; store: KeptSessions } {
    const db = openDatabase(':memory:');
    opened.push(db);
    const catalog = new Catalog(db);
    catalog.addProject({
      id: 'p1' as ProjectId,
      root: '/repo',
      name: 'repo',
      createdAt: 1,
    });
    for (const id of ['w1', 'w2']) {
      catalog.insertWorkspace({
        id: id as WorkspaceId,
        projectId: 'p1' as ProjectId,
        name: id,
        branch: id,
        path: `/repo/${id}`,
        baseCommit: 'abc',
        createdAt: 2,
        archivedAt: null,
        setupFingerprint: null,
        named: true,
      });
    }
    return { db, store: new KeptSessions(db) };
  }

  const kept = (id: string, patch: Partial<TerminalSessionInfo> = {}) =>
    remainsOf(
      live({
        id: id as TerminalSessionId,
        programs: [byAgent({ id: '', state: 'done', message: id })],
        ...patch,
      }),
    )!;

  it('puts, lists, updates and deletes, keeping each field it was given, oldest first', () => {
    const { store } = setUp();
    const second = kept('b', { createdAt: 20 });
    const first = kept('a', { createdAt: 10 });
    store.put(second);
    store.put(first);
    expect(store.all()).toEqual([first, second]);

    const changed: PastSessionInfo = {
      ...first,
      title: 'renamed',
      status: { kind: 'past', lastSeen: 'blocked' },
      endedDuring: 'working',
      endedAt: 4321,
      programs: [
        {
          ...byAgent({ id: '', state: 'done', app: 'claude', title: 'T', message: 'M' }),
          since: 1234,
        },
        claimed({ id: 'c', state: 'error' }),
      ],
    };
    store.put(changed);
    expect(store.all()).toEqual([changed, second]);

    store.delete(first.id);
    expect(store.all()).toEqual([second]);
    store.delete(first.id);
    expect(store.all()).toEqual([second]);
  });

  it('reads a row written before records were stamped as the oldest', () => {
    const { db, store } = setUp();
    const unstamped = JSON.stringify(kept('old'), (key, value: unknown) =>
      key === 'since' ? undefined : value,
    );
    db.prepare('INSERT INTO kept_sessions (id, workspace_id, info) VALUES (?, ?, ?)').run(
      'old',
      'w1',
      unstamped,
    );
    const [read] = store.all();
    expect(read?.programs[0]?.since).toBe(0);
    expect(read).not.toHaveProperty('endedAt');
  });

  it('reads past sessions from removed agents without rewriting their records', () => {
    const { db, store } = setUp();
    const past = kept('legacy', {
      title: 'Release notes',
      name: 'Release notes',
      resumeId: 'original-conversation',
    });
    const insert = db.prepare(
      'INSERT INTO kept_sessions (id, workspace_id, info) VALUES (?, ?, ?)',
    );
    const rows = [
      { ...past, agent: 'qwen', programs: [] },
      { ...past, id: 'legacy-result', agent: 'aider' },
    ];
    for (const row of rows) insert.run(row.id, row.workspaceId, JSON.stringify(row));

    const sessions = store.all();
    expect(sessions).toEqual([
      { ...past, programs: [] },
      {
        ...past,
        id: 'legacy-result',
      },
    ]);
    expect(sessions.every((session) => session.agent === undefined && !canResume(session))).toBe(
      true,
    );
    expect(db.prepare('SELECT info FROM kept_sessions ORDER BY id').all()).toEqual(
      rows.map((row) => ({ info: JSON.stringify(row) })),
    );
  });

  it('removes a workspace’s rows when the workspace is deleted', () => {
    const { db, store } = setUp();
    store.put(kept('a'));
    store.put(kept('b', { workspaceId: 'w2' as WorkspaceId }));
    new Catalog(db).deleteWorkspace('w1' as WorkspaceId);
    expect(store.all().map(({ id }) => id)).toEqual(['b']);
  });

  it('skips a row it cannot read, says so, and leaves it in the table', () => {
    const { db, store } = setUp();
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const good = kept('good');
    store.put(good);
    const insert = db.prepare(
      'INSERT INTO kept_sessions (id, workspace_id, info) VALUES (?, ?, ?)',
    );
    insert.run('junk', 'w1', 'not json');
    insert.run('shape', 'w1', JSON.stringify({ id: 'shape', workspaceId: 'w1' }));
    insert.run('other', 'w1', JSON.stringify({ ...good, id: 'someone-else' }));
    insert.run(
      'state',
      'w1',
      JSON.stringify({
        ...good,
        id: 'state',
        programs: [{ id: '', state: 'melting', source: 'agent' }],
      }),
    );

    insert.run(
      'waits',
      'w1',
      JSON.stringify({
        ...good,
        id: 'waits',
        programs: [{ id: '', state: 'blocked', kind: 'permission', source: 'agent' }],
      }),
    );

    insert.run('empty', 'w1', JSON.stringify({ ...good, id: 'empty', programs: [] }));

    expect(store.all()).toEqual([good]);
    expect(error).toHaveBeenCalledTimes(6);
    expect(db.prepare('SELECT id FROM kept_sessions ORDER BY id').all()).toEqual([
      { id: 'empty' },
      { id: 'good' },
      { id: 'junk' },
      { id: 'other' },
      { id: 'shape' },
      { id: 'state' },
      { id: 'waits' },
    ]);
  });
});
