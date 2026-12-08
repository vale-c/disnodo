import { useState } from 'react';
import type { TerminalSessionId } from '@shared/terminal';
import { landingOf, placeOf, type Landing } from './attending';
import { docketOf, nextRequest, type Docket, type DocketRow } from './docket';
import type { Selection } from './selection';

interface AttendingInput {
  /** The active workspaces in sidebar order, each with the row the sidebar draws. */
  readonly rows: readonly DocketRow[];
  readonly selection: Selection | undefined;
  readonly activeId: TerminalSessionId | undefined;
  /** Takes the window to a place, with the keyboard there. */
  readonly land: (landing: Landing) => void;
}

export interface Attending {
  readonly docket: Docket;
  readonly next: () => void;
}

/** Next walks the open requests. Previous workspace (`Alt+0`) is the way back. */
export function useAttending({ rows, selection, activeId, land }: AttendingInput): Attending {
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set());
  const docket = docketOf(rows);

  const next = () => {
    const found = nextRequest(docket.line, shown, placeOf(selection, activeId));
    if (!found) return;
    setShown(found.shown);
    land(landingOf(found.request));
  };

  return { docket, next };
}
