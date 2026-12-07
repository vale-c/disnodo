import { useState } from 'react';
import type { TerminalSessionId, TerminalSessionInfo } from '@shared/terminal';
import type { ProjectInfo, WorkspaceId } from '@shared/workspace';
import {
  deferredKey,
  homeReleased,
  landingOf,
  parseDeferred,
  placeOf,
  type Home,
  type Landing,
} from './attending';
import {
  atPlace,
  docketOf,
  headOf,
  laterTitle,
  nextRequest,
  requestsAt,
  toggleLater,
  type Docket,
  type DocketRow,
} from './docket';
import type { Selection } from './selection';

interface Walk {
  /** Where the first Next that moved the window left from. */
  readonly home: Home | undefined;
  /** The keys Next has shown since the last Back. */
  readonly shown: ReadonlySet<string>;
}

const fresh: Walk = { home: undefined, shown: new Set() };

interface AttendingInput {
  /** The active workspaces in sidebar order, each with the row the sidebar draws. */
  readonly rows: readonly DocketRow[];
  readonly projects: readonly ProjectInfo[];
  readonly selection: Selection | undefined;
  readonly activeId: TerminalSessionId | undefined;
  readonly sessions: readonly TerminalSessionInfo[];
  /** Takes the window to a place, with the keyboard there. */
  readonly land: (landing: Landing) => void;
}

export interface Attending {
  readonly docket: Docket;
  /** The keys of the requests put off. A row shows one as later. */
  readonly deferred: ReadonlySet<string>;
  /** The workspace the Timetable look plates. */
  readonly head: WorkspaceId | undefined;
  /** Present while home is held. */
  readonly back: { readonly name: string } | undefined;
  readonly next: () => void;
  readonly goBack: () => void;
  /** What the palette calls Later, absent while no request is on screen. */
  readonly laterTitle: string | undefined;
  /** Puts off the requests on screen, or takes them up again. Does nothing with none on screen. */
  readonly later: () => void;
}

function readDeferred(): string | null {
  try {
    return sessionStorage.getItem(deferredKey);
  } catch {
    return null;
  }
}

const newWorkspaceName = 'New workspace';

/**
 * The docket, and the walk through it: Next pulls the request that is due,
 * Back returns to where Next first left from. Nothing here runs from a
 * background event.
 */
export function useAttending({
  rows,
  projects,
  selection,
  activeId,
  sessions,
  land,
}: AttendingInput): Attending {
  const [walk, setWalk] = useState(fresh);
  const [deferred, setDeferred] = useState(() => parseDeferred(readDeferred()));
  const docket = docketOf(rows, deferred);
  const here = placeOf(selection, activeId);
  const sessionIds = new Set(sessions.map(({ id }) => id));

  // The one place that lets go of home. State is set while rendering, so no frame shows a Back
  // that no longer leads anywhere.
  const released =
    walk.home !== undefined &&
    homeReleased(walk.home, {
      selection,
      activeId,
      workspaceIds: new Set(rows.map(({ workspace }) => workspace.id)),
      projectIds: new Set(projects.map(({ id }) => id)),
      sessionIds,
    });
  if (released) setWalk(fresh);
  const held = released ? undefined : walk.home;

  const next = () => {
    const found = nextRequest(docket.line, walk.shown, here);
    if (!found) return;
    const leaves = selection !== undefined && !atPlace(found.request, here);
    setWalk({
      shown: found.shown,
      home:
        held ??
        (leaves
          ? { selection, ...(activeId !== undefined && { sessionId: activeId }) }
          : undefined),
    });
    land(landingOf(found.request));
  };

  const goBack = () => {
    if (!held) return;
    const sessionId =
      held.sessionId !== undefined && sessionIds.has(held.sessionId) ? held.sessionId : undefined;
    land({ selection: held.selection, ...(sessionId !== undefined && { sessionId }) });
    setWalk(fresh);
  };

  const present = requestsAt(docket.line, here);
  const later = () => {
    if (present.length === 0) return;
    // Pruned here and nowhere else: the lists are empty for a moment after a reload.
    const next = toggleLater(docket.line, here, deferred);
    sessionStorage.setItem(deferredKey, JSON.stringify([...next]));
    setDeferred(next);
  };

  const homeId = held?.selection.kind === 'workspace' ? held.selection.id : undefined;
  const homeName = rows.find(({ workspace }) => workspace.id === homeId)?.workspace.name;

  return {
    docket,
    deferred,
    head: headOf(docket),
    back: held && { name: homeName ?? newWorkspaceName },
    next,
    goBack,
    laterTitle: laterTitle(present),
    later,
  };
}
