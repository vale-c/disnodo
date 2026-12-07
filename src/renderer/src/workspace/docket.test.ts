import { describe, expect, it } from 'vitest';
import { needKinds, type Need, type NeedKind } from '@shared/attention';
import type { TerminalSessionId } from '@shared/terminal';
import type { ProjectId, WorkspaceId, WorkspaceInfo } from '@shared/workspace';
import {
  atPlace,
  docketOf,
  docketParts,
  docketRows,
  headOf,
  laterTitle,
  nextRequest,
  requestsAt,
  toggleLater,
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

/** A need whose key is its own name, so tests read as the order they expect. */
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
    const { line } = docketOf(
      [
        row(
          'a',
          need('a-claim', 'claim', 1, 's1'),
          need('a-result', 'result', 2, 's1'),
          need('a-approve', 'approve', 9, 's1'),
        ),
        row('b', need('b-error', 'error', 1, 's2'), need('b-answer', 'answer', 5, 's2')),
      ],
      none,
    );
    expect(keys(line)).toEqual(['b-answer', 'a-approve', 'b-error', 'a-result', 'a-claim']);
  });

  it('orders arrival ahead of sidebar order, and sidebar order breaks a tie', () => {
    const { line } = docketOf(
      [
        row('a', need('a-late', 'approve', 8, 's1')),
        row('b', need('b-early', 'approve', 2, 's2')),
        row('c', need('c-tie', 'approve', 8, 's3')),
      ],
      none,
    );
    expect(keys(line)).toEqual(['b-early', 'a-late', 'c-tie']);
  });

  it('breaks a tie in one row by the order the row lists its needs', () => {
    const { line } = docketOf(
      [row('a', need('first', 'answer', 4, 's1'), need('second', 'approve', 4, 's1'))],
      none,
    );
    expect(keys(line)).toEqual(['first', 'second']);
  });

  it('puts every deferred request after the ones that are not, in the same order', () => {
    const rows = [
      row('a', need('a-approve', 'approve', 1, 's1'), need('a-result', 'result', 2, 's1')),
      row('b', need('b-approve', 'approve', 3, 's2'), need('b-claim', 'claim', 4, 's2')),
    ];
    const { line } = docketOf(rows, new Set(['a-approve', 'b-claim']));
    expect(keys(line)).toEqual(['b-approve', 'a-result', 'a-approve', 'b-claim']);
    expect(line.map(({ deferred }) => deferred)).toEqual([false, false, true, true]);
  });

  it('counts requests that are not deferred, and deferred ones apart', () => {
    const rows = [
      row(
        'a',
        need('a1', 'approve', 1, 's1'),
        need('a2', 'input', 2, 's1'),
        need('a3', 'result', 3, 's1'),
        need('a4', 'claim', 4, 's1'),
      ),
      row('b', need('b1', 'error', 5, 's2'), need('b2', 'server', 6)),
    ];
    const docket = docketOf(rows, new Set(['a2', 'b2']));
    expect([docket.blocked, docket.ready, docket.later]).toEqual([1, 2, 2]);
  });

  it('never counts a claim, deferred or not, though it stays in the line', () => {
    const rows = [row('a', need('claim', 'claim', 1, 's1'))];
    for (const deferred of [none, new Set(['claim'])]) {
      const docket = docketOf(rows, deferred);
      expect(docket.line).toHaveLength(1);
      expect([docket.blocked, docket.ready, docket.later]).toEqual([0, 0, 0]);
    }
  });

  it('lists two requests of one session as two', () => {
    const docket = docketOf(
      [row('a', need('x', 'approve', 1, 's1'), need('y', 'approve', 2, 's1'))],
      none,
    );
    expect(docket.blocked).toBe(2);
  });

  it('carries each need to its workspace, and skips rows that are not usable', () => {
    const { line } = docketOf(
      [
        { workspace: workspace('gone'), row: { kind: 'archived' } },
        { workspace: workspace('lost'), row: { kind: 'unavailable', text: 'missing' } },
        row('a', need('a1', 'approve', 1, 's1')),
      ],
      none,
    );
    expect(line.map(({ key, workspaceId }) => [key, workspaceId])).toEqual([['a1', 'a']]);
  });

  it('ignores a deferred key that matches no request, and is empty for no rows', () => {
    expect(docketOf([], new Set(['ghost']))).toEqual({ line: [], blocked: 0, ready: 0, later: 0 });
  });
});

describe('headOf', () => {
  const head = (rows: readonly DocketRow[], deferred: ReadonlySet<string> = none) =>
    headOf(docketOf(rows, deferred));

  it('plates the workspace of the blocked request that arrived first, not the first in sidebar order', () => {
    expect(
      head([
        row('a', need('a-approve', 'approve', 9, 's1')),
        row('b', need('b-answer', 'answer', 2, 's2')),
      ]),
    ).toBe('b');
  });

  it('breaks a tie by sidebar order', () => {
    expect(
      head([row('a', need('a1', 'approve', 5, 's1')), row('b', need('b1', 'approve', 5, 's2'))]),
    ).toBe('a');
  });

  it('plates nothing when the first request in line is not blocked', () => {
    expect(head([row('a', need('a-result', 'result', 1, 's1'))])).toBeUndefined();
    expect(head([row('a', need('a-claim', 'claim', 1, 's1'))])).toBeUndefined();
    expect(head([])).toBeUndefined();
  });

  it('plates nothing when the first request in line is deferred', () => {
    expect(head([row('a', need('a1', 'approve', 1, 's1'))], new Set(['a1']))).toBeUndefined();
  });

  it('plates nothing for a workspace the docket does not count', () => {
    const rows = [{ workspace: workspace('gone'), row: { kind: 'archived' } } as const];
    expect(head(rows)).toBeUndefined();
  });
});

describe('docketParts', () => {
  const parts = (blocked: number, ready: number, later: number) =>
    docketParts({ blocked, ready, later });

  it('names each count that is not zero, blocked first and later last', () => {
    expect(parts(2, 1, 1)).toEqual([
      { level: 'blocked', count: 2, word: 'waiting' },
      { level: 'ready', count: 1, word: 'ready' },
      { level: 'later', count: 1, word: 'later' },
    ]);
    expect(parts(0, 3, 0).map(({ word }) => word)).toEqual(['ready']);
    expect(parts(1, 0, 0).map(({ word }) => word)).toEqual(['waiting']);
    expect(parts(0, 0, 2)).toEqual([{ level: 'later', count: 2, word: 'later' }]);
  });

  it('is empty when nothing waits, so no button is drawn', () => {
    expect(parts(0, 0, 0)).toEqual([]);
  });
});

describe('laterTitle', () => {
  const request = (key: string, deferred: boolean): Request => ({
    ...need(key, 'approve', 1, 's1'),
    workspaceId: ws('a'),
    deferred,
  });

  it('is absent when no request is on screen', () => {
    expect(laterTitle([])).toBeUndefined();
  });

  it('says it will put off what is not deferred, counting what is there', () => {
    expect(laterTitle([request('x', false)])).toBe('Put off this request');
    expect(laterTitle([request('x', false), request('y', false)])).toBe('Put off these 2 requests');
    expect(laterTitle([request('x', true), request('y', false)])).toBe('Put off these 2 requests');
  });

  it('says it will take them up again only when all are deferred', () => {
    expect(laterTitle([request('x', true)])).toBe('Take up this request again');
    expect(laterTitle([request('x', true), request('y', true)])).toBe(
      'Take up these 2 requests again',
    );
  });
});

describe('docketRows', () => {
  it('keeps sidebar order and leaves out a workspace with no row', () => {
    const order = [workspace('a'), workspace('b'), workspace('c')];
    const rows = new Map([
      [ws('c'), usable([])],
      [ws('a'), usable([])],
    ]);
    expect(docketRows(order, rows).map(({ workspace: { id } }) => id)).toEqual(['a', 'c']);
  });
});

describe('atPlace and requestsAt', () => {
  const session = { ...need('k', 'approve', 1, 's1'), workspaceId: ws('a'), deferred: false };
  const environment = { ...need('e', 'server', 1), workspaceId: ws('a'), deferred: false };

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

  it('lists what is on screen, deferred ones included, in line order', () => {
    const second = { ...session, key: 'k2', deferred: true };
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
  const lineOf = (deferred: readonly string[] = []) => docketOf(rows, new Set(deferred)).line;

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
    const line = docketOf([row('a', need('env', 'server', 1))], none).line;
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
    const line = docketOf(
      [
        row('a', need('x', 'approve', 1, 's1'), need('y', 'approve', 2, 's1')),
        row('b', need('z', 'approve', 3, 's2')),
      ],
      none,
    ).line;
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
    const line = docketOf(
      [row('a', need('x', 'approve', 1, 's1'), need('y', 'result', 2, 's1'))],
      none,
    ).line;
    expect(nextRequest(line, none, place('a', 's1'))?.request.key).toBe('x');
  });

  it('reaches a blocked request that arose after Next passed its place before the ready ones', () => {
    const before = docketOf(
      [
        row('a', need('a-approve', 'approve', 1, 's1')),
        row('b', need('b-result', 'result', 2, 's2')),
      ],
      none,
    ).line;
    const first = nextRequest(before, none, undefined);
    expect(first?.request.key).toBe('a-approve');
    const after = docketOf(
      [
        row('a', need('a-approve', 'approve', 1, 's1'), need('a-new', 'approve', 9, 's1')),
        row('b', need('b-result', 'result', 2, 's2')),
      ],
      none,
    ).line;
    expect(nextRequest(after, first?.shown ?? none, place('b', 's2'))?.request.key).toBe('a-new');
  });

  it('shows a blocked request that is not shown before any ready one or claim', () => {
    const line = docketOf(
      [
        row('a', need('claim', 'claim', 0, 's1'), need('ready', 'result', 1, 's1')),
        row('b', need('blocked', 'approve', 9, 's2')),
      ],
      none,
    ).line;
    expect(nextRequest(line, none, undefined)?.request.key).toBe('blocked');
  });

  it('never shows a deferred request while another is open', () => {
    const line = lineOf(['a-approve', 'b-approve', 'c-answer', 'c-server']);
    expect(keys(line)).toEqual(['a-result', 'a-approve', 'b-approve', 'c-answer', 'c-server']);
    expect(nextRequest(line, none, undefined)?.request.key).toBe('a-result');
    // The only open request is on screen: Next stays, and never goes to a deferred one.
    expect(nextRequest(line, none, place('a', 's1'))?.request.key).toBe('a-result');
    expect(nextRequest(line, new Set(['a-result']), place('z'))?.request.key).toBe('a-result');
  });

  it('shows deferred requests, in line order, once nothing else is open', () => {
    const line = lineOf(keys(lineOf()));
    expect(line.every(({ deferred }) => deferred)).toBe(true);
    const first = nextRequest(line, none, undefined);
    expect(first?.request.key).toBe('a-approve');
    expect(nextRequest(line, first?.shown ?? none, place('a', 's1'))?.request.key).toBe(
      'b-approve',
    );
  });

  it('counts a claim as open, so deferred requests wait behind it', () => {
    const line = docketOf(
      [row('a', need('blocked', 'approve', 1, 's1'), need('claim', 'claim', 2, 's1'))],
      new Set(['blocked']),
    ).line;
    expect(nextRequest(line, none, undefined)?.request.key).toBe('claim');
  });

  it('does not change the set it was given', () => {
    const shown = new Set(['a-approve']);
    nextRequest(lineOf(), shown, place('b', 's2'));
    expect([...shown]).toEqual(['a-approve']);
  });
});

describe('toggleLater', () => {
  const rows = [
    row(
      'a',
      need('a1', 'approve', 1, 's1'),
      need('a2', 'result', 2, 's1'),
      need('a-env', 'server', 3),
    ),
    row('b', need('b1', 'approve', 4, 's2')),
  ];
  const lineOf = (deferred: ReadonlySet<string>) => docketOf(rows, deferred).line;

  it('defers every request on screen', () => {
    const next = toggleLater(lineOf(none), place('a', 's1'), none);
    expect([...next].sort()).toEqual(['a-env', 'a1', 'a2']);
  });

  it('defers them all when only some are deferred', () => {
    const deferred = new Set(['a1']);
    const next = toggleLater(lineOf(deferred), place('a', 's1'), deferred);
    expect([...next].sort()).toEqual(['a-env', 'a1', 'a2']);
  });

  it('takes them all back up when each is deferred, and leaves the others', () => {
    const deferred = new Set(['a1', 'a2', 'a-env', 'b1']);
    const next = toggleLater(lineOf(deferred), place('a', 's1'), deferred);
    expect([...next]).toEqual(['b1']);
  });

  it('leaves what is not on screen alone', () => {
    const deferred = new Set(['b1']);
    const next = toggleLater(lineOf(deferred), place('a', 's1'), deferred);
    expect(next.has('b1')).toBe(true);
  });

  it('defers a claim along with the rest, though it is never counted', () => {
    const line = docketOf([row('a', need('claim', 'claim', 1, 's1'))], none).line;
    expect([...toggleLater(line, place('a', 's1'), none)]).toEqual(['claim']);
  });

  it('prunes keys that are no longer open', () => {
    const deferred = new Set(['a1', 'closed']);
    const next = toggleLater(lineOf(deferred), place('b', 's2'), deferred);
    expect([...next].sort()).toEqual(['a1', 'b1']);
    expect(toggleLater(lineOf(deferred), undefined, deferred)).toEqual(new Set(['a1']));
  });

  it('does not change the set it was given', () => {
    const deferred = new Set(['a1', 'closed']);
    toggleLater(lineOf(deferred), place('a', 's1'), deferred);
    expect([...deferred]).toEqual(['a1', 'closed']);
  });

  it('is undone by pressing it again', () => {
    const line = lineOf(none);
    const deferred = toggleLater(line, place('b', 's2'), none);
    const again = toggleLater(lineOf(deferred), place('b', 's2'), deferred);
    expect(again.size).toBe(0);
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

  it('never closes a request by seeing it, and keeps the counts and the order honest', () => {
    for (let seed = 1; seed <= runs; seed += 1) {
      const next = random(seed);
      const { rows, places } = world(next);
      const at = `seed ${seed}`;
      const initial = docketOf(rows, none).line;
      const openKeys = new Set(keys(initial));
      let deferred: ReadonlySet<string> = new Set(
        initial.filter(() => next() < 0.3).map(({ key }) => key),
      );
      let shown: ReadonlySet<string> = none;
      let here: Place | undefined =
        next() < 0.2 ? undefined : places[Math.floor(next() * places.length)];

      for (let step = 0; step < 25; step += 1) {
        const docket = docketOf(rows, deferred);
        const label = `${at}, step ${step}`;
        // 1. seeing resolves nothing
        expect(new Set(keys(docket.line)), label).toEqual(openKeys);
        // 2. the counts add up to the requests that are not claims
        const counted = docket.line.filter(({ kind }) => needKinds[kind].level !== 'claim');
        expect(docket.blocked + docket.ready + docket.later, label).toBe(counted.length);

        const operation = next();
        if (operation < 0.5) {
          const result = nextRequest(docket.line, shown, here);
          if (docket.line.length === 0) {
            expect(result, label).toBeUndefined();
            continue;
          }
          if (result === undefined) throw new Error(`${label}: no request from a non-empty line`);
          const open = docket.line.filter(({ deferred: later }) => !later);
          // 3. a deferred request waits while anything else is open
          if (open.length > 0) expect(result.request.deferred, label).toBe(false);
          // 6. a blocked request that is not shown comes before any ready one or claim
          const seen = new Set([...shown, ...keys(requestsAt(docket.line, here))]);
          if (open.some(({ key, kind }) => !seen.has(key) && needKinds[kind].level === 'blocked')) {
            expect(needKinds[result.request.kind].level, label).toBe('blocked');
          }
          shown = result.shown;
          here = placeOfRequest(result.request);
        } else if (operation < 0.8) {
          deferred = toggleLater(docket.line, here, deferred);
        } else {
          here = next() < 0.15 ? undefined : places[Math.floor(next() * places.length)];
        }
      }
    }
  });

  it('visits every request before any place twice, with nothing deferred', () => {
    for (let seed = 1; seed <= runs; seed += 1) {
      const next = random(seed * 7919);
      const { rows, places } = world(next);
      const { line } = docketOf(rows, none);
      const at = `seed ${seed * 7919}`;
      // A place that holds no request, or the new-workspace form, which holds none.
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
      const deferred = new Set(
        docketOf(rows, none)
          .line.filter(() => next() < 0.4)
          .map(({ key }) => key),
      );
      const { line } = docketOf(rows, deferred);
      const empty = [undefined, ...places].filter((start) => requestsAt(line, start).length === 0);
      const start = empty[Math.floor(next() * empty.length)];
      expect(nextRequest(line, none, start)?.request, `seed ${seed * 104729}`).toBe(line[0]);
    }
  });
});
