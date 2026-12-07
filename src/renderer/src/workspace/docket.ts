import { needKinds, type Need, type NeedLevel } from '@shared/attention';
import type { TerminalSessionId } from '@shared/terminal';
import type { WorkspaceId, WorkspaceInfo } from '@shared/workspace';
import type { WorkspaceRow } from './workspace-row';

/** What the sidebar draws for one workspace, in sidebar order. */
export interface DocketRow {
  readonly workspace: WorkspaceInfo;
  readonly row: WorkspaceRow;
}

export interface Request extends Need {
  readonly workspaceId: WorkspaceId;
  readonly deferred: boolean;
}

export interface Docket {
  /** Every open request, in the order Next visits. */
  readonly line: readonly Request[];
  /** Requests not deferred. */
  readonly blocked: number;
  readonly ready: number;
  /** Deferred blocked and ready requests. Claims are in the line and in no count. */
  readonly later: number;
}

/** What is on screen: a workspace, and the session shown in it if any. */
export interface Place {
  readonly workspaceId: WorkspaceId;
  readonly sessionId?: TerminalSessionId;
}

/** The workspaces in sidebar order, each with the row the sidebar draws for it. */
export function docketRows(
  order: readonly WorkspaceInfo[],
  rows: ReadonlyMap<WorkspaceId, WorkspaceRow>,
): readonly DocketRow[] {
  return order.flatMap((workspace) => {
    const row = rows.get(workspace.id);
    return row ? [{ workspace, row }] : [];
  });
}

const levelRank: Record<NeedLevel, number> = { blocked: 0, ready: 1, claim: 2 };

/**
 * Every need the rows show, blocked then ready then claims, each by arrival,
 * ties by sidebar order and then by the row's own order. Deferred requests
 * follow in the same order. A need no row shows is not open.
 */
export function docketOf(rows: readonly DocketRow[], deferred: ReadonlySet<string>): Docket {
  const found = rows.flatMap(({ workspace, row }, position) =>
    row.kind === 'usable'
      ? row.needs.map((need, index) => ({
          request: { ...need, workspaceId: workspace.id, deferred: deferred.has(need.key) },
          position,
          index,
        }))
      : [],
  );
  found.sort(
    (a, b) =>
      Number(a.request.deferred) - Number(b.request.deferred) ||
      levelRank[needKinds[a.request.kind].level] - levelRank[needKinds[b.request.kind].level] ||
      a.request.since - b.request.since ||
      a.position - b.position ||
      a.index - b.index,
  );
  const line = found.map(({ request }) => request);

  let blocked = 0;
  let ready = 0;
  let later = 0;
  for (const request of line) {
    const level = needKinds[request.kind].level;
    if (level === 'claim') continue;
    if (request.deferred) later += 1;
    else if (level === 'blocked') blocked += 1;
    else ready += 1;
  }
  return { line, blocked, ready, later };
}

/** Next and Later share this test, so they agree on what the developer is looking at. */
export function atPlace(request: Request, here: Place | undefined): boolean {
  if (here?.workspaceId !== request.workspaceId) return false;
  return request.sessionId === undefined || request.sessionId === here.sessionId;
}

export function requestsAt(line: readonly Request[], here: Place | undefined): readonly Request[] {
  return line.filter((request) => atPlace(request, here));
}

/**
 * The request Next shows, and the keys shown since the last Back, which the
 * caller keeps for the next call. Only requests that are not deferred are
 * candidates while any is open. Whatever is on screen counts as shown, so the
 * first candidate that is not shown comes next; once every candidate has been
 * shown the set starts again from what is on screen.
 */
export function nextRequest(
  line: readonly Request[],
  shown: ReadonlySet<string>,
  here: Place | undefined,
): { readonly request: Request; readonly shown: ReadonlySet<string> } | undefined {
  const open = line.filter((request) => !request.deferred);
  const candidates = open.length > 0 ? open : line;
  const [first] = candidates;
  if (first === undefined) return undefined;

  const onScreen = requestsAt(line, here).map((request) => request.key);
  let seen = new Set([...shown, ...onScreen]);
  let request = candidates.find((candidate) => !seen.has(candidate.key));
  if (request === undefined) {
    seen = new Set(onScreen);
    request = candidates.find((candidate) => !seen.has(candidate.key)) ?? first;
  }
  // Landing on a place shows everything that is on screen there, not only this request.
  const there: Place = {
    workspaceId: request.workspaceId,
    ...(request.sessionId !== undefined && { sessionId: request.sessionId }),
  };
  for (const present of requestsAt(line, there)) seen.add(present.key);
  return { request, shown: seen };
}

/**
 * Later for what is on screen: defers every request there, or takes them all
 * back up when each is already deferred. The result holds only keys that are
 * open now, so a deferral for a closed request does not linger.
 */
export function toggleLater(
  line: readonly Request[],
  here: Place | undefined,
  deferred: ReadonlySet<string>,
): ReadonlySet<string> {
  const present = requestsAt(line, here);
  const defer = present.some((request) => !request.deferred);
  const next = new Set(line.filter((request) => deferred.has(request.key)).map(({ key }) => key));
  for (const request of present) {
    if (defer) next.add(request.key);
    else next.delete(request.key);
  }
  return next;
}

/** The workspace the Timetable look plates: that of the first request in line, if it is blocked and not deferred. */
export function headOf(docket: Docket): WorkspaceId | undefined {
  const [first] = docket.line;
  return first && !first.deferred && needKinds[first.kind].level === 'blocked'
    ? first.workspaceId
    : undefined;
}

export interface DocketPart {
  readonly level: 'blocked' | 'ready' | 'later';
  readonly count: number;
  readonly word: 'waiting' | 'ready' | 'later';
}

/** What the docket button says: each count that is not zero, blocked first and deferred last. */
export function docketParts({
  blocked,
  ready,
  later,
}: Pick<Docket, 'blocked' | 'ready' | 'later'>): DocketPart[] {
  const parts: DocketPart[] = [
    { level: 'blocked', count: blocked, word: 'waiting' },
    { level: 'ready', count: ready, word: 'ready' },
    { level: 'later', count: later, word: 'later' },
  ];
  return parts.filter(({ count }) => count > 0);
}

/**
 * What the palette calls Later for the requests on screen, saying what it
 * will do. Absent when none is on screen.
 */
export function laterTitle(present: readonly Request[]): string | undefined {
  if (present.length === 0) return undefined;
  const take = present.every((request) => request.deferred);
  const what = present.length === 1 ? 'this request' : `these ${present.length} requests`;
  return take ? `Take up ${what} again` : `Put off ${what}`;
}
