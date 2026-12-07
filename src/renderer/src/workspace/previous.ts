import type { WorkspaceId } from '@shared/workspace';
import type { Selection } from './selection';

/** The workspace shown last, which is the one on screen while one is, and the one before it. */
export interface Trail {
  readonly last: WorkspaceId | undefined;
  readonly before: WorkspaceId | undefined;
}

export const noTrail: Trail = { last: undefined, before: undefined };

/** The window can come to show a workspace without being told to, as when the one shown is forgotten. */
function settled(trail: Trail, shown: WorkspaceId | undefined): Trail {
  return shown === undefined || shown === trail.last ? trail : { last: shown, before: trail.last };
}

/**
 * The trail once the window goes to `next` from `shown`, the workspace on screen if one is.
 * The form for a new workspace is not a place to return to, so going to it, and coming back
 * from it to the workspace it covered, leave the trail as it was.
 */
export function trailTo(trail: Trail, shown: WorkspaceId | undefined, next: Selection): Trail {
  const now = settled(trail, shown);
  if (next.kind === 'new' || next.id === now.last) return now;
  return { last: next.id, before: now.last };
}

/** Where Previous workspace goes. From the form for a new workspace, it is the workspace left for it. */
export function previousOf(trail: Trail, shown: WorkspaceId | undefined): WorkspaceId | undefined {
  const now = settled(trail, shown);
  return shown === undefined ? now.last : now.before;
}
