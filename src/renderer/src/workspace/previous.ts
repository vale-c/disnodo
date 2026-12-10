import type { WorkspaceId } from '@shared/workspace';
import type { Selection } from './selection';

export interface Trail {
  readonly last: WorkspaceId | undefined;
  readonly before: WorkspaceId | undefined;
}

export const noTrail: Trail = { last: undefined, before: undefined };

/** The window can show a workspace unasked, as when the one shown is forgotten. */
function settled(trail: Trail, shown: WorkspaceId | undefined): Trail {
  return shown === undefined || shown === trail.last ? trail : { last: shown, before: trail.last };
}

/** The new-workspace form is not a place to return to, so it never enters the trail. */
export function trailTo(trail: Trail, shown: WorkspaceId | undefined, next: Selection): Trail {
  const now = settled(trail, shown);
  if (next.kind === 'new' || next.id === now.last) return now;
  return { last: next.id, before: now.last };
}

export function previousOf(trail: Trail, shown: WorkspaceId | undefined): WorkspaceId | undefined {
  const now = settled(trail, shown);
  return shown === undefined ? now.last : now.before;
}
