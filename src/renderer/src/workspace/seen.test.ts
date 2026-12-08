import { describe, expect, it } from 'vitest';
import type { Need, NeedKind } from '@shared/attention';
import type { TerminalSessionId } from '@shared/terminal';
import type { WorkspaceId } from '@shared/workspace';
import { newlySeen, parseSeen, withoutSeen } from './seen';
import type { WorkspaceRow } from './workspace-row';

const ws = (id: string) => id as WorkspaceId;
const sid = (id: string) => id as TerminalSessionId;

const need = (key: string, kind: NeedKind, session?: string): Need => ({
  kind,
  fact: key,
  since: 0,
  key,
  ...(session !== undefined && { sessionId: sid(session) }),
});

const usable = (...needs: Need[]): WorkspaceRow => ({
  kind: 'usable',
  lead: { glyph: 'idle', label: 'idle' },
  needs,
  activity: { text: '', source: 'observed' },
  serviceText: '',
});

const row = usable(
  need('approve', 'approve', 's1'),
  need('result', 'result', 's1'),
  need('stopped', 'stopped', 's2'),
  need('server', 'server'),
);
const rows = new Map([[ws('a'), row]]);
const keys = (r: WorkspaceRow) => (r.kind === 'usable' ? r.needs.map(({ key }) => key) : []);

describe('newlySeen', () => {
  it('sees what the shown session reports, but never a blocked request or a failed service', () => {
    expect(newlySeen(rows, { workspaceId: ws('a'), sessionId: sid('s1') }, new Set())).toEqual([
      'result',
    ]);
    expect(newlySeen(rows, { workspaceId: ws('a') }, new Set())).toEqual([]);
  });

  it('sees nothing of another session, workspace, or what was seen already', () => {
    expect(newlySeen(rows, { workspaceId: ws('a'), sessionId: sid('s2') }, new Set())).toEqual([
      'stopped',
    ]);
    expect(newlySeen(rows, { workspaceId: ws('b'), sessionId: sid('s1') }, new Set())).toEqual([]);
    expect(newlySeen(rows, undefined, new Set())).toEqual([]);
    expect(
      newlySeen(rows, { workspaceId: ws('a'), sessionId: sid('s1') }, new Set(['result'])),
    ).toEqual([]);
  });
});

describe('withoutSeen', () => {
  it('drops seen needs that clear on view, and keeps blocked requests and failed services', () => {
    const seen = new Set(['approve', 'result', 'server']);
    expect(keys(withoutSeen(row, seen))).toEqual(['approve', 'stopped', 'server']);
    expect(withoutSeen(row, new Set())).toBe(row);
  });
});

describe('parseSeen', () => {
  it('reads the strings of an array, and anything else as nothing seen', () => {
    expect([...parseSeen('["a/1","b/2",3]')]).toEqual(['a/1', 'b/2']);
    for (const stored of [null, '', 'not json', '{"a":1}', 'null'])
      expect(parseSeen(stored).size, String(stored)).toBe(0);
  });
});
