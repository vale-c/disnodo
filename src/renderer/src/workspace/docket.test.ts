import { describe, expect, it } from 'vitest';
import { needKinds, type Need, type NeedKind } from '@shared/attention';
import type { TerminalSessionId } from '@shared/terminal';
import type { ProjectId, WorkspaceId, WorkspaceInfo } from '@shared/workspace';
import {
  atPlace,
  docketOf,
  nextRequest,
  requestsAt,
  type DocketRow,
  type Place,
  type Request,
} from './docket';
import type { WorkspaceRow } from './workspace-row';

const ws = (id: string) => id as WorkspaceId;
const sid = (id: string) => id as TerminalSessionId;

const workspace = (id: string): WorkspaceInfo => ({
  id: ws(id),
  projectId: 'p' as ProjectId,
  name: id,
  branch: id,
  path: `/home/dev/${id}`,
  displayPath: `~/${id}`,
  archived: false,
  checkout: { kind: 'ready', branch: id },
  ports: [],
  prepared: true,
  environment: { phase: 'idle' },
});

const usable = (needs: readonly Need[]): WorkspaceRow => ({
  kind: 'usable',
  lead: { glyph: 'idle', label: 'idle' },
  needs,
  activity: { text: '', source: 'observed' },
  serviceText: '',
});

const need = (key: string, kind: NeedKind, since: number, session?: string): Need => ({
  kind,
  fact: key,
  since,
  key,
  ...(session !== undefined && { sessionId: sid(session) }),
});

const row = (id: string, ...needs: Need[]): DocketRow => ({
  workspace: workspace(id),
  row: usable(needs),
});

const keys = (requests: readonly Request[]) => requests.map(({ key }) => key);
const none: ReadonlySet<string> = new Set();
const place = (workspaceId: string, sessionId?: string): Place => ({
  workspaceId: ws(workspaceId),
  ...(sessionId !== undefined && { sessionId: sid(sessionId) }),
});

describe('docketOf', () => {
  it('lists blocked, then ready, then claims, each by arrival', () => {
    const { line } = docketOf([
      row(
        'a',
        need('a-claim', 'claim', 1, 's1'),
        need('a-result', 'result', 2, 's1'),
        need('a-approve', 'approve', 9, 's1'),
      ),
      row('b', need('b-error', 'error', 1, 's2'), need('b-answer', 'answer', 5, 's2')),
    ]);
    expect(keys(line)).toEqual(['b-answer', 'a-approve', 'b-error', 'a-result', 'a-claim']);
  });

  it('orders arrival ahead of sidebar order, and sidebar order breaks a tie', () => {
    const { line } = docketOf([
      row('a', need('a-late', 'approve', 8, 's1')),
      row('b', need('b-early', 'approve', 2, 's2')),
      row('c', need('c-tie', 'approve', 8, 's3')),
    ]);
    expect(keys(line)).toEqual(['b-early', 'a-late', 'c-tie']);
  });

  it('breaks a tie in one row by the order the row lists its needs', () => {
    const { line } = docketOf([
      row('a', need('first', 'answer', 4, 's1'), need('second', 'approve', 4, 's1')),
    ]);
    expect(keys(line)).toEqual(['first', 'second']);
  });

  it('carries each need to its workspace, and skips rows that are not usable', () => {
    const { line } = docketOf([
      { workspace: workspace('gone'), row: { kind: 'archived' } },
      { workspace: workspace('lost'), row: { kind: 'unavailable', text: 'missing' } },
      row('a', need('a1', 'approve', 1, 's1')),
    ]);
    expect(line.map(({ key, workspaceId }) => [key, workspaceId])).toEqual([['a1', 'a']]);
  });

  it('counts blocked and ready requests, never a claim, though it stays in the line', () => {
    const docket = docketOf([
      row('a', need('a1', 'approve', 1, 's1'), need('a2', 'result', 2, 's1')),
      row('b', need('b1', 'claim', 3, 's2'), need('b2', 'server', 4)),
    ]);
    expect(docket.line).toHaveLength(4);
    expect([docket.blocked, docket.ready]).toEqual([1, 2]);
  });

  it('is empty for no rows', () => {
    expect(docketOf([])).toEqual({ line: [], blocked: 0, ready: 0 });
  });
});

describe('atPlace and requestsAt', () => {
  const session = { ...need('k', 'approve', 1, 's1'), workspaceId: ws('a') };
  const environment = { ...need('e', 'server', 1), workspaceId: ws('a') };

  it('holds a session request on the shown session of its workspace only', () => {
    expect(atPlace(session, place('a', 's1'))).toBe(true);
    expect(atPlace(session, place('a', 's2'))).toBe(false);
    expect(atPlace(session, place('a'))).toBe(false);
    expect(atPlace(session, place('b', 's1'))).toBe(false);
  });

  it('holds a request with no session on its workspace, whatever session is shown', () => {
    expect(atPlace(environment, place('a'))).toBe(true);
    expect(atPlace(environment, place('a', 's2'))).toBe(true);
    expect(atPlace(environment, place('b'))).toBe(false);
  });

  it('holds nothing while the new-workspace form is on screen', () => {
    expect(atPlace(session, undefined)).toBe(false);
    expect(atPlace(environment, undefined)).toBe(false);
  });

  it('lists what is on screen, in line order', () => {
    const second = { ...session, key: 'k2' };
    expect(keys(requestsAt([session, environment, second], place('a', 's1')))).toEqual([
      'k',
      'e',
      'k2',
    ]);
    expect(requestsAt([session], undefined)).toEqual([]);
  });
});

describe('nextRequest', () => {
  const rows = [
    row('a', need('a-approve', 'approve', 1, 's1'), need('a-result', 'result', 5, 's1')),
    row('b', need('b-approve', 'approve', 2, 's2')),
    row('c', need('c-answer', 'answer', 3, 's3'), need('c-server', 'server', 4)),
  ];
  const lineOf = () => docketOf(rows).line;

  it('shows the first request in line order from a place with none', () => {
    const line = lineOf();
    expect(nextRequest(line, none, undefined)?.request.key).toBe('a-approve');
    expect(nextRequest(line, none, place('z'))?.request.key).toBe('a-approve');
  });

  it('has nothing to show when nothing is open', () => {
    expect(nextRequest([], none, undefined)).toBeUndefined();
  });

  it('walks the line, and starts again once it has shown everything', () => {
    const line = lineOf();
    const walked: string[] = [];
    let shown: ReadonlySet<string> = none;
    let here: Place | undefined = undefined;
    for (let step = 0; step < 5; step += 1) {
      const next = nextRequest(line, shown, here);
      if (!next) throw new Error('the line is not empty');
      walked.push(next.request.key);
      shown = next.shown;
      here = place(next.request.workspaceId, next.request.sessionId);
    }
    // Landing on c's session shows c's server request on screen too, so it is not visited alone.
    expect(walked).toEqual(['a-approve', 'b-approve', 'c-answer', 'a-approve', 'b-approve']);
  });

  it('lands a request with no session on its workspace', () => {
    const line = docketOf([row('a', need('env', 'server', 1))]).line;
    const first = nextRequest(line, none, undefined);
    expect(first?.request.key).toBe('env');
    expect(nextRequest(line, first?.shown ?? none, place('a'))?.request.key).toBe('env');
  });

  it('counts what is on screen as shown, so it never answers with where the developer is', () => {
    const line = lineOf();
    const next = nextRequest(line, none, place('a', 's1'));
    expect(next?.request.key).toBe('b-approve');
    expect(next?.shown.has('a-approve')).toBe(true);
    expect(next?.shown.has('a-result')).toBe(true);
  });

  it('counts both requests of a session as shown once it lands there', () => {
    const line = docketOf([
      row('a', need('x', 'approve', 1, 's1'), need('y', 'approve', 2, 's1')),
      row('b', need('z', 'approve', 3, 's2')),
    ]).line;
    const first = nextRequest(line, none, undefined);
    expect(first?.request.key).toBe('x');
    expect([...(first?.shown ?? [])].sort()).toEqual(['x', 'y']);
    expect(nextRequest(line, first?.shown ?? none, place('a', 's1'))?.request.key).toBe('z');
  });

  it('starts the set again once every request has been shown', () => {
    const line = lineOf();
    const all = new Set(keys(line));
    const next = nextRequest(line, all, place('b', 's2'));
    expect(next?.request.key).toBe('a-approve');
    expect(next?.shown.has('c-answer')).toBe(false);
  });

  it('goes past the request it is on when every one has been shown', () => {
    const line = lineOf();
    const next = nextRequest(line, new Set(keys(line)), place('a', 's1'));
    expect(next?.request.key).toBe('b-approve');
  });

  it('lands on the first request when every one is on screen', () => {
    const line = docketOf([
      row('a', need('x', 'approve', 1, 's1'), need('y', 'result', 2, 's1')),
    ]).line;
    expect(nextRequest(line, none, place('a', 's1'))?.request.key).toBe('x');
  });

  it('reaches a blocked request that arose after Next passed its place before the ready ones', () => {
    const before = docketOf([
      row('a', need('a-approve', 'approve', 1, 's1')),
      row('b', need('b-result', 'result', 2, 's2')),
    ]).line;
    const first = nextRequest(before, none, undefined);
    expect(first?.request.key).toBe('a-approve');
    const after = docketOf([
      row('a', need('a-approve', 'approve', 1, 's1'), need('a-new', 'approve', 9, 's1')),
      row('b', need('b-result', 'result', 2, 's2')),
    ]).line;
    expect(nextRequest(after, first?.shown ?? none, place('b', 's2'))?.request.key).toBe('a-new');
  });

  it('does not change the set it was given', () => {
    const shown = new Set(['a-approve']);
    nextRequest(lineOf(), shown, place('b', 's2'));
    expect([...shown]).toEqual(['a-approve']);
  });
});

/** mulberry32: small, seeded, and the same on every machine. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('the docket over random worlds', () => {
  const runs = 400;
  const kinds = Object.keys(needKinds) as NeedKind[];
  const sessionless: readonly NeedKind[] = ['server', 'setup'];

  interface World {
    readonly rows: readonly DocketRow[];
    readonly places: readonly Place[];
  }

  function world(next: () => number): World {
    const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!;
    const rows: DocketRow[] = [];
    const places: Place[] = [];
    const count = 1 + Math.floor(next() * 4);
    for (let w = 0; w < count; w += 1) {
      const id = `w${w}`;
      const sessions = Array.from({ length: 1 + Math.floor(next() * 3) }, (_, s) => `${id}s${s}`);
      places.push(place(id), ...sessions.map((session) => place(id, session)));
      if (next() < 0.15) {
        rows.push({ workspace: workspace(id), row: { kind: 'archived' } });
        continue;
      }
      const needs = Array.from({ length: Math.floor(next() * 5) }, (_, n): Need => {
        const kind = pick(kinds);
        // Few distinct stamps, so ties are common.
        const since = Math.floor(next() * 6);
        const session = sessionless.includes(kind) ? undefined : pick(sessions);
        return need(`${id}/${n}`, kind, since, session);
      });
      rows.push({ workspace: workspace(id), row: usable(needs) });
    }
    return { rows, places };
  }

  const placeOfRequest = (request: Request): Place => place(request.workspaceId, request.sessionId);

  it('visits every request before any place twice', () => {
    for (let seed = 1; seed <= runs; seed += 1) {
      const next = random(seed * 7919);
      const { rows, places } = world(next);
      const { line } = docketOf(rows);
      const at = `seed ${seed * 7919}`;
      const empty = [undefined, ...places].filter((start) => requestsAt(line, start).length === 0);
      let here = empty[Math.floor(next() * empty.length)];
      let shown: ReadonlySet<string> = none;
      const covered = new Set<string>();
      const landed = new Set<string>();

      for (let press = 0; press < line.length; press += 1) {
        const result = nextRequest(line, shown, here);
        if (result === undefined) throw new Error(`${at}: no request from a non-empty line`);
        here = placeOfRequest(result.request);
        shown = result.shown;
        const name = `${here.workspaceId}/${here.sessionId ?? ''}`;
        if (covered.size < line.length) {
          expect(landed.has(name), `${at}, press ${press}: ${name} twice`).toBe(false);
        }
        landed.add(name);
        for (const request of requestsAt(line, here)) covered.add(request.key);
      }
      expect(covered.size, at).toBe(line.length);
    }
  });

  it('starts from line[0] when nothing is shown and the place holds no request', () => {
    for (let seed = 1; seed <= runs; seed += 1) {
      const next = random(seed * 104729);
      const { rows, places } = world(next);
      const { line } = docketOf(rows);
      const empty = [undefined, ...places].filter((start) => requestsAt(line, start).length === 0);
      const start = empty[Math.floor(next() * empty.length)];
      expect(nextRequest(line, none, start)?.request, `seed ${seed * 104729}`).toBe(line[0]);
    }
  });
});
