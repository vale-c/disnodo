import { describe, expect, it } from 'vitest';
import type { TerminalSessionId } from '@shared/terminal';
import type { ProjectId, WorkspaceId } from '@shared/workspace';
import { landingOf, placeOf } from './attending';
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
