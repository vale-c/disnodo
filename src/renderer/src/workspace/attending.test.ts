import { expect, it } from 'vitest';
import type { TerminalSessionId } from '@shared/terminal';
import type { WorkspaceId } from '@shared/workspace';
import { landingOf } from './attending';

const request = (sessionId?: string) => ({
  kind: 'approve' as const,
  fact: 'x',
  since: 1,
  key: 'k',
  workspaceId: 'a' as WorkspaceId,
  ...(sessionId !== undefined && { sessionId: sessionId as TerminalSessionId }),
});

it('lands a request with no session on its workspace, showing the output', () => {
  expect(landingOf(request('s1'))).toMatchObject({ sessionId: 's1' });
  expect(landingOf(request())).toEqual({
    selection: { kind: 'workspace', id: 'a' },
    output: true,
  });
});
