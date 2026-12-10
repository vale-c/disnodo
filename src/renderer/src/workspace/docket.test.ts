import { describe, expect, it } from 'vitest';
import { needKinds, type Need, type NeedKind } from '@shared/attention';
import type { TerminalSessionId } from '@shared/terminal';
import type { ProjectId, WorkspaceId, WorkspaceInfo } from '@shared/workspace';
import {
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
  it('lists blocked before ready, each by arrival, then sidebar order, skipping unusable rows', () => {
    const { line } = docketOf([
      { workspace: workspace('gone'), row: { kind: 'archived' } },
      row('a', need('a-result', 'result', 2, 's1'), need('a-approve', 'approve', 9, 's1')),
      row('b', need('b-error', 'error', 1, 's2'), need('b-answer', 'answer', 5, 's2')),
      row('c', need('c-approve', 'approve', 9, 's3')),
    ]);
    expect(keys(line)).toEqual(['b-answer', 'a-approve', 'c-approve', 'b-error', 'a-result']);
  });
});

describe('nextRequest', () => {
  const rows = [
    row('a', need('a-approve', 'approve', 1, 's1'), need('a-result', 'result', 5, 's1')),
    row('b', need('b-approve', 'approve', 2, 's2')),
    row('c', need('c-answer', 'answer', 3, 's3'), need('c-server', 'server', 4)),
  ];
  const line = docketOf(rows).line;

  it('never answers with where the developer already is', () => {
    expect(nextRequest(line, none, place('a', 's1'))?.request.key).toBe('b-approve');
  });

  it('starts again from the top once everything has been shown', () => {
    const next = nextRequest(line, new Set(keys(line)), place('b', 's2'));
    expect(next?.request.key).toBe('a-approve');
    expect(next?.shown.has('c-answer')).toBe(false);
  });

  it('reaches a blocked request that arose behind it before the ready ones ahead', () => {
    const before = docketOf([
      row('a', need('a-approve', 'approve', 1, 's1')),
      row('b', need('b-result', 'result', 2, 's2')),
    ]).line;
    const first = nextRequest(before, none, undefined);
    const after = docketOf([
      row('a', need('a-approve', 'approve', 1, 's1'), need('a-new', 'approve', 9, 's1')),
      row('b', need('b-result', 'result', 2, 's2')),
    ]).line;
    expect(nextRequest(after, first?.shown ?? none, place('b', 's2'))?.request.key).toBe('a-new');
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
});
