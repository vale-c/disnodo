import { useState } from 'react';
import type { TerminalSessionId, TerminalSessionInfo } from '@shared/terminal';
import type { ProjectInfo } from '@shared/workspace';
import { homeReleased, landingOf, placeOf, type Home, type Landing } from './attending';
import { atPlace, docketOf, nextRequest, type Docket, type DocketRow } from './docket';
import type { Selection } from './selection';

interface Walk {
  readonly home: Home | undefined;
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
  readonly back: { readonly name: string } | undefined;
  readonly next: () => void;
  readonly goBack: () => void;
}

const newWorkspaceName = 'New task';

export function useAttending({
  rows,
  projects,
  selection,
  activeId,
  sessions,
  land,
}: AttendingInput): Attending {
  const [walk, setWalk] = useState(fresh);
  const docket = docketOf(rows);
  const here = placeOf(selection, activeId);
  const sessionIds = new Set(sessions.map(({ id }) => id));

  // State is set while rendering, so no frame shows a Back that no longer leads anywhere.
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

  const homeId = held?.selection.kind === 'workspace' ? held.selection.id : undefined;
  const homeName = rows.find(({ workspace }) => workspace.id === homeId)?.workspace.name;

  return {
    docket,
    back: held && { name: homeName ?? newWorkspaceName },
    next,
    goBack,
  };
}
