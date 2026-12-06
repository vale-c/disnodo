import { describe, expect, it } from 'vitest';
import type { TerminalSessionInfo } from '@shared/terminal';
import type { EnvironmentState, WorkspaceId, WorkspaceInfo } from '@shared/workspace';
import { workspaceStatus } from './workspace-status';

const workspace = (patch: Partial<WorkspaceInfo> = {}): WorkspaceInfo => ({
  id: 'w' as WorkspaceId,
  projectId: 'p' as WorkspaceInfo['projectId'],
  name: 'fix-login',
  branch: 'fix-login',
  displayPath: '~/w/fix-login',
  archived: false,
  checkout: { kind: 'ready', branch: 'fix-login' },
  ports: [41000],
  prepared: true,
  environment: { phase: 'idle' },
  ...patch,
});

const running = (environment: EnvironmentState) => workspace({ environment });

const blockedAgent = {
  status: { kind: 'running' },
  programs: [{ state: 'blocked', kind: 'permission' }],
} as unknown as TerminalSessionInfo;

describe('workspaceStatus', () => {
  it('reports the environment in a few words', () => {
    expect(workspaceStatus(workspace(), [])).toEqual({ glyph: 'idle', text: '' });
    expect(workspaceStatus(running({ phase: 'setting-up', since: 0 }), [])).toEqual({
      glyph: 'active',
      text: 'setting up',
    });
    expect(workspaceStatus(running({ phase: 'running', since: 0, page: null }), []).text).toBe(
      'starting',
    );
    expect(
      workspaceStatus(
        running({ phase: 'running', since: 0, page: { url: 'http://localhost:1/', port: 1 } }),
        [],
      ),
    ).toEqual({ glyph: 'live', text: 'running' });
    expect(
      workspaceStatus(running({ phase: 'exited', exit: { code: 1, signal: null } }), []),
    ).toEqual({ glyph: 'failure', text: 'exit 1' });
    expect(
      workspaceStatus(running({ phase: 'exited', exit: { code: 0, signal: null } }), []).glyph,
    ).toBe('idle');
  });

  it('puts an agent that needs the user before the environment', () => {
    const status = workspaceStatus(running({ phase: 'setting-up', since: 0 }), [blockedAgent]);
    expect(status).toEqual({ glyph: 'attention', text: 'needs input' });
  });

  it('says when the checkout is gone or was never finished', () => {
    expect(workspaceStatus(workspace({ checkout: { kind: 'missing' } }), []).text).toBe('missing');
    expect(workspaceStatus(workspace({ checkout: { kind: 'incomplete' } }), []).text).toBe(
      'interrupted',
    );
  });

  it('does not call a checkout it could not read idle', () => {
    expect(workspaceStatus(workspace({ checkout: { kind: 'unknown' } }), []).glyph).toBe('unknown');
  });
});
