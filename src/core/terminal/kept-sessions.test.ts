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
import { KeptSessions, remainsOf, type PastSessionInfo } from './kept-sessions';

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
  it('keeps what a developer would come back for, and nothing else', () => {
    // Antigravity has no resume of its own.
    expect(remainsOf(live({ agent: 'antigravity' }))).toBeUndefined();
    expect(remainsOf(live({ agent: 'antigravity' }), { keepAgent: true })).toMatchObject({
      agent: 'antigravity',
      status: { kind: 'past' },
    });
    expect(remainsOf(live({ programs: [claimed({ id: '', state: 'working' })] }))).toBeUndefined();
    expect(remainsOf(live({ agent: 'codex' }))).toBeUndefined();
    expect(remainsOf(live({ agent: 'claude', resumeId: 'abc' }))).toMatchObject({
      status: { kind: 'past' },
      resumeId: 'abc',
    });
    expect(
      remainsOf(
        live({
          programs: [
            byAgent({ id: 'old', state: 'done' }),
            claimed({ id: 'b', state: 'error' }),
            byAgent({ id: '', state: 'blocked' }),
          ],
        }),
      ),
    ).toMatchObject({
      status: { kind: 'past', lastSeen: 'blocked' },
      programs: [{ id: 'old' }, { id: 'b' }],
    });
    // An observed end is kept as it is, with no `lastSeen` guessed on top.
    const ended = remainsOf(
      live({ endedDuring: 'blocked', programs: [byAgent({ id: '', state: 'working' })] }),
    );
    expect(ended).toMatchObject({ status: { kind: 'past' }, endedDuring: 'blocked' });
    expect(ended?.status).not.toHaveProperty('lastSeen');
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
    insert.run('other', 'w1', JSON.stringify({ ...good, id: 'someone-else' }));
    expect(store.all()).toEqual([good]);
    expect(error).toHaveBeenCalledTimes(2);
    expect(db.prepare('SELECT id FROM kept_sessions ORDER BY id').all()).toEqual([
      { id: 'good' },
      { id: 'junk' },
      { id: 'other' },
    ]);
  });
});
