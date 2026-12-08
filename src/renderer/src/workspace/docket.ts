import { needKinds, type Need, type NeedLevel } from '@shared/attention';
import type { TerminalSessionId } from '@shared/terminal';
import type { WorkspaceId, WorkspaceInfo } from '@shared/workspace';
import type { WorkspaceRow } from './workspace-row';

export interface DocketRow {
  readonly workspace: WorkspaceInfo;
  readonly row: WorkspaceRow;
}

export interface Request extends Need {
  readonly workspaceId: WorkspaceId;
}

export interface Docket {
  /** Every open request, in the order Next visits. */
  readonly line: readonly Request[];
  readonly blocked: number;
  /** Claims are in the line and in no count. */
  readonly ready: number;
}

export interface Place {
  readonly workspaceId: WorkspaceId;
  readonly sessionId?: TerminalSessionId;
}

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

export function docketOf(rows: readonly DocketRow[]): Docket {
  const found = rows.flatMap(({ workspace, row }, position) =>
    row.kind === 'usable'
      ? row.needs.map((need, index) => ({
          request: { ...need, workspaceId: workspace.id },
          position,
          index,
        }))
      : [],
  );
  found.sort(
    (a, b) =>
      levelRank[needKinds[a.request.kind].level] - levelRank[needKinds[b.request.kind].level] ||
      a.request.since - b.request.since ||
      a.position - b.position ||
      a.index - b.index,
  );
  const line = found.map(({ request }) => request);

  let blocked = 0;
  let ready = 0;
  for (const request of line) {
    const level = needKinds[request.kind].level;
    if (level === 'blocked') blocked += 1;
    else if (level === 'ready') ready += 1;
  }
  return { line, blocked, ready };
}

export function atPlace(request: Request, here: Place | undefined): boolean {
  if (here?.workspaceId !== request.workspaceId) return false;
  return request.sessionId === undefined || request.sessionId === here.sessionId;
}

export function requestsAt(line: readonly Request[], here: Place | undefined): readonly Request[] {
  return line.filter((request) => atPlace(request, here));
}

/** The caller keeps the returned `shown` and passes it to the next call. */
export function nextRequest(
  line: readonly Request[],
  shown: ReadonlySet<string>,
  here: Place | undefined,
): { readonly request: Request; readonly shown: ReadonlySet<string> } | undefined {
  const [first] = line;
  if (first === undefined) return undefined;

  const onScreen = requestsAt(line, here).map((request) => request.key);
  let seen = new Set([...shown, ...onScreen]);
  let request = line.find((candidate) => !seen.has(candidate.key));
  if (request === undefined) {
    seen = new Set(onScreen);
    request = line.find((candidate) => !seen.has(candidate.key)) ?? first;
  }
  // Landing on a place shows everything that is on screen there, not only this request.
  const there: Place = {
    workspaceId: request.workspaceId,
    ...(request.sessionId !== undefined && { sessionId: request.sessionId }),
  };
  for (const present of requestsAt(line, there)) seen.add(present.key);
  return { request, shown: seen };
}

export interface DocketPart {
  readonly level: 'blocked' | 'ready';
  readonly count: number;
  readonly word: 'waiting' | 'ready';
}

export function docketParts({ blocked, ready }: Pick<Docket, 'blocked' | 'ready'>): DocketPart[] {
  const parts: DocketPart[] = [
    { level: 'blocked', count: blocked, word: 'waiting' },
    { level: 'ready', count: ready, word: 'ready' },
  ];
  return parts.filter(({ count }) => count > 0);
}
