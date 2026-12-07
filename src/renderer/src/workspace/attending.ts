import type { TerminalSessionId } from '@shared/terminal';
import type { ProjectId, WorkspaceId } from '@shared/workspace';
import type { Place, Request } from './docket';
import type { Selection } from './selection';

/** The place Next left, which Back returns to. */
export interface Home {
  readonly selection: Selection;
  readonly sessionId?: TerminalSessionId;
}

/** Where Next or Back takes the window. */
export interface Landing extends Home {
  /** The run pane shows the service's output, for a request that has no session. */
  readonly output?: true;
}

export function landingOf(request: Request): Landing {
  const selection: Selection = { kind: 'workspace', id: request.workspaceId };
  return request.sessionId === undefined
    ? { selection, output: true }
    : { selection, sessionId: request.sessionId };
}

/** What is on screen, as `atPlace` reads it: nothing while the new-workspace form is shown. */
export function placeOf(
  selection: Selection | undefined,
  activeId: TerminalSessionId | undefined,
): Place | undefined {
  return selection?.kind === 'workspace'
    ? { workspaceId: selection.id, ...(activeId !== undefined && { sessionId: activeId }) }
    : undefined;
}

/** What the window holds that decides whether `home` is still a place to return to. */
export interface Surroundings {
  readonly selection: Selection | undefined;
  readonly activeId: TerminalSessionId | undefined;
  /** Workspaces in the sidebar's order. */
  readonly workspaceIds: ReadonlySet<WorkspaceId>;
  readonly projectIds: ReadonlySet<ProjectId>;
  readonly sessionIds: ReadonlySet<TerminalSessionId>;
}

/**
 * Home is let go when its workspace has left the sidebar's order, or when the
 * developer is back at it by another route. A home whose session is gone is
 * reached once its workspace is.
 */
export function homeReleased(home: Home, now: Surroundings): boolean {
  const { selection, sessionId } = home;
  const present =
    selection.kind === 'workspace'
      ? now.workspaceIds.has(selection.id)
      : now.projectIds.has(selection.projectId);
  if (!present) return true;
  if (!sameSelection(selection, now.selection)) return false;
  return sessionId === undefined || sessionId === now.activeId || !now.sessionIds.has(sessionId);
}

function sameSelection(selection: Selection, other: Selection | undefined): boolean {
  if (other?.kind !== selection.kind) return false;
  return selection.kind === 'workspace'
    ? other.kind === 'workspace' && other.id === selection.id
    : other.kind === 'new' && other.projectId === selection.projectId;
}

/** Where the deferred keys are kept, so a reload of the window keeps them and a relaunch forgets them. */
export const deferredKey = 'disnodo:deferred';

/** Anything that is not an array of strings reads as nothing deferred. */
export function parseDeferred(stored: string | null): ReadonlySet<string> {
  if (stored === null) return new Set();
  let value: unknown;
  try {
    value = JSON.parse(stored);
  } catch {
    return new Set();
  }
  if (!Array.isArray(value)) return new Set();
  const keys: unknown[] = value;
  return keys.every((key): key is string => typeof key === 'string') ? new Set(keys) : new Set();
}
