import type { TerminalSessionId } from '@shared/terminal';
import type { Place, Request } from './docket';
import type { Selection } from './selection';

export interface Landing {
  readonly selection: Selection;
  readonly sessionId?: TerminalSessionId;
  /** The run pane shows the service's output, for a request that has no session. */
  readonly output?: true;
}

export function landingOf(request: Request): Landing {
  const selection: Selection = { kind: 'workspace', id: request.workspaceId };
  return request.sessionId === undefined
    ? { selection, output: true }
    : { selection, sessionId: request.sessionId };
}

export function placeOf(
  selection: Selection | undefined,
  activeId: TerminalSessionId | undefined,
): Place | undefined {
  return selection?.kind === 'workspace'
    ? { workspaceId: selection.id, ...(activeId !== undefined && { sessionId: activeId }) }
    : undefined;
}
