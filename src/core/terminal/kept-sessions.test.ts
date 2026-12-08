import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type {
  ProgramRecord,
  ReportedProgram,
  ReportSource,
  TerminalSessionId,
  TerminalSessionInfo,
} from '@shared/terminal';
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
  agent: 'gemini',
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
  it('keeps results and errors, with their text', () => {
    const programs = [
      byAgent({ id: '', state: 'done', message: 'Rebased onto main' }),
      byAgent({ id: 'lint', state: 'error', title: 'Lint failed' }),
    ];
    expect(remainsOf(live({ programs }))).toEqual({
      id: 's1',
      workspaceId,
      title: 'Claude Code',
      cwd: '/repo/one',
      size: { cols: 80, rows: 24 },
      status: { kind: 'past' },
      createdAt: 10,
      agent: 'gemini',
      programs,
    });
  });

  it('keeps a session its agent can resume, with the id it resumes by', () => {
    const resumable = remainsOf(live({ agent: 'claude', resumeId: 'abc' }));
    expect(resumable).toMatchObject({ agent: 'claude', resumeId: 'abc', programs: [] });
    // Until its id is known, a Codex session that left nothing else leaves no row.
    expect(remainsOf(live({ agent: 'codex' }))).toBeUndefined();
    expect(remainsOf(live({ agent: 'codex', resumeId: 'abc' }))).toMatchObject({
      agent: 'codex',
      resumeId: 'abc',
    });
  });

  // Gemini CLI has no resume of its own, so a session of it is like a plain one here.
  it('leaves nothing for an idle or plain session', () => {
    expect(remainsOf(live())).toBeUndefined();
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

  it('drops the process and the screen', () => {
    const kept = remainsOf(live({ programs: [byAgent({ id: '', state: 'done' })] }));
    expect(kept?.status).toEqual({ kind: 'past' });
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

  it('puts, lists, updates and deletes, oldest first', () => {
    const { store } = setUp();
    const second = kept('b', { createdAt: 20 });
    const first = kept('a', { createdAt: 10 });
    store.put(second);
    store.put(first);
    expect(store.all()).toEqual([first, second]);

    const changed = { ...first, title: 'renamed', endedDuring: 'working' as const };
    store.put(changed);
    expect(store.all()).toEqual([changed, second]);

    store.delete(first.id);
    expect(store.all()).toEqual([second]);
    store.delete(first.id);
    expect(store.all()).toEqual([second]);
  });

  it('round-trips finished records of both sources, and what the agent was doing', () => {
    const { store } = setUp();
    const info: PastSessionInfo = {
      ...kept('a'),
      status: { kind: 'past', lastSeen: 'blocked' },
      programs: [
        byAgent({ id: '', state: 'done', app: 'claude', title: 'T', message: 'M' }),
        claimed({ id: 'c', state: 'error' }),
      ],
    };
    store.put(info);
    expect(store.all()).toEqual([info]);
  });

  it('keeps when a record arose and when an end was seen', () => {
    const { store } = setUp();
    const info: PastSessionInfo = {
      ...kept('a'),
      endedDuring: 'working',
      endedAt: 4321,
      programs: [{ ...byAgent({ id: '', state: 'done' }), since: 1234 }],
    };
    store.put(info);
    const [read] = store.all();
    expect(read?.endedAt).toBe(4321);
    expect(read?.programs[0]?.since).toBe(1234);
    expect(read).toEqual(info);
  });

  it('carries both from a live session into what it leaves', () => {
    const left = remainsOf(
      live({
        endedDuring: 'blocked',
        endedAt: 99,
        programs: [{ ...byAgent({ id: '', state: 'error' }), since: 55 }],
      }),
    );
    expect(left?.endedAt).toBe(99);
    expect(left?.programs[0]?.since).toBe(55);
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

  it('removes a workspace’s rows when the workspace is deleted', () => {
    const { db, store } = setUp();
    store.put(kept('a'));
    store.put(kept('b', { workspaceId: 'w2' as WorkspaceId }));
    new Catalog(db).deleteWorkspace('w1' as WorkspaceId);
    expect(store.all().map(({ id }) => id)).toEqual(['b']);
  });

  it('refuses a row for a workspace that does not exist', () => {
    const { store } = setUp();
    expect(() => {
      store.put(kept('a', { workspaceId: 'nope' as WorkspaceId }));
    }).toThrow();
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

    // A record that still waits would make a past session read as waiting.
    insert.run(
      'waits',
      'w1',
      JSON.stringify({
        ...good,
        id: 'waits',
        programs: [{ id: '', state: 'blocked', kind: 'permission', source: 'agent' }],
      }),
    );

    // One that left nothing would be listed with nothing to say.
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
