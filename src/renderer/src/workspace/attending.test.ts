import { describe, expect, it } from 'vitest';
import type { TerminalSessionId } from '@shared/terminal';
import type { ProjectId, WorkspaceId } from '@shared/workspace';
import {
  homeReleased,
  landingOf,
  parseDeferred,
  placeOf,
  type Home,
  type Surroundings,
} from './attending';
import type { Request } from './docket';
import type { Selection } from './selection';

const ws = (id: string) => id as WorkspaceId;
const sid = (id: string) => id as TerminalSessionId;
const workspace = (id: string): Selection => ({ kind: 'workspace', id: ws(id) });
const draft = (project: string): Selection => ({ kind: 'new', projectId: project as ProjectId });

const request = (workspaceId: string, sessionId?: string): Request => ({
  kind: 'approve',
  fact: 'x',
  since: 1,
  key: 'k',
  workspaceId: ws(workspaceId),
  deferred: false,
  ...(sessionId !== undefined && { sessionId: sid(sessionId) }),
});

describe('landingOf', () => {
  it('lands a session request on its session', () => {
    expect(landingOf(request('a', 's1'))).toEqual({ selection: workspace('a'), sessionId: 's1' });
  });

  it('lands a request with no session on its workspace, showing the output', () => {
    expect(landingOf(request('a'))).toEqual({ selection: workspace('a'), output: true });
  });
});

describe('placeOf', () => {
  it('is the workspace and the session shown', () => {
    expect(placeOf(workspace('a'), sid('s1'))).toEqual({ workspaceId: 'a', sessionId: 's1' });
    expect(placeOf(workspace('a'), undefined)).toEqual({ workspaceId: 'a' });
  });

  it('is nothing for the new-workspace form, or for no selection', () => {
    expect(placeOf(draft('p'), sid('s1'))).toBeUndefined();
    expect(placeOf(undefined, undefined)).toBeUndefined();
  });
});

describe('homeReleased', () => {
  const now = (over: Partial<Surroundings> = {}): Surroundings => ({
    selection: workspace('b'),
    activeId: sid('t1'),
    workspaceIds: new Set([ws('a'), ws('b')]),
    projectIds: new Set(['p' as ProjectId]),
    sessionIds: new Set([sid('s1'), sid('s2'), sid('t1')]),
    ...over,
  });
  const home = (selection: Selection, sessionId?: string): Home => ({
    selection,
    ...(sessionId !== undefined && { sessionId: sid(sessionId) }),
  });

  it('holds home while the developer is elsewhere', () => {
    expect(homeReleased(home(workspace('a'), 's1'), now())).toBe(false);
    expect(homeReleased(home(draft('p')), now())).toBe(false);
  });

  it('lets go once the developer is back at the same workspace and session', () => {
    const there = now({ selection: workspace('a'), activeId: sid('s1') });
    expect(homeReleased(home(workspace('a'), 's1'), there)).toBe(true);
  });

  it('holds home while another session of its workspace is shown', () => {
    const there = now({ selection: workspace('a'), activeId: sid('s2') });
    expect(homeReleased(home(workspace('a'), 's1'), there)).toBe(false);
  });

  it('lets go of a home with no session at its workspace, whatever session is shown', () => {
    const there = now({ selection: workspace('a'), activeId: sid('s2') });
    expect(homeReleased(home(workspace('a')), there)).toBe(true);
  });

  it('lets go once the developer is at its workspace and its session is gone', () => {
    const there = now({
      selection: workspace('a'),
      activeId: sid('s2'),
      sessionIds: new Set([sid('s2')]),
    });
    expect(homeReleased(home(workspace('a'), 's1'), there)).toBe(true);
  });

  it('lets go of the new-workspace form when its form is shown again', () => {
    expect(homeReleased(home(draft('p')), now({ selection: draft('p') }))).toBe(true);
    expect(homeReleased(home(draft('p')), now({ selection: draft('q') }))).toBe(false);
  });

  it('lets go once its workspace has left the sidebar order, or its project is gone', () => {
    expect(homeReleased(home(workspace('a')), now({ workspaceIds: new Set([ws('b')]) }))).toBe(
      true,
    );
    expect(homeReleased(home(draft('p')), now({ projectIds: new Set() }))).toBe(true);
  });
});

describe('parseDeferred', () => {
  it('reads the keys of an array of strings', () => {
    expect([...parseDeferred('["a/1","b/2"]')]).toEqual(['a/1', 'b/2']);
    expect(parseDeferred('[]').size).toBe(0);
  });

  it('reads anything else as nothing deferred', () => {
    for (const stored of [
      null,
      '',
      'not json',
      '{"a":1}',
      '"a"',
      'null',
      '7',
      '["a",1]',
      '[["a"]]',
      '[null]',
    ])
      expect(parseDeferred(stored).size, String(stored)).toBe(0);
  });
});
