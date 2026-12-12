import { describe, expect, it } from 'vitest';
import type { Need, NeedKind } from '@shared/attention';
import type { TerminalSessionId } from '@shared/terminal';
import type { WorkspaceId } from '@shared/workspace';
import { notificationOf, wanted, type Arrival } from './notify';

const arrival = (workspace: string, kind: NeedKind, fact: string): Arrival => {
  const need: Need = {
    kind,
    fact,
    since: 0,
    key: `${workspace}/${kind}`,
    sessionId: `${workspace}-s` as TerminalSessionId,
  };
  return { workspaceId: workspace as WorkspaceId, workspace, who: 'Claude Code', need, live: true };
};

describe('notificationOf', () => {
  it('makes one notification of news from several workspaces, opening the one that waits', () => {
    const notification = notificationOf([
      arrival('web', 'result', 'turn ended'),
      arrival('api', 'answer', 'Which branch?'),
    ]);
    expect(notification?.target).toEqual({ workspaceId: 'api', sessionId: 'api-s' });
    expect(notificationOf([])).toBeUndefined();
  });
});

describe('wanted', () => {
  it('follows the setting for waiting and for finishing separately', () => {
    const waits = arrival('a', 'approve', '');
    const finished = arrival('a', 'stopped', '');
    expect(wanted(waits, { waits: false, finishes: true })).toBe(false);
    expect(wanted(finished, { waits: false, finishes: true })).toBe(true);
    expect(wanted(finished, { waits: true, finishes: false })).toBe(false);
  });
});
