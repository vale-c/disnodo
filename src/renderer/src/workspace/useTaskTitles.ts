import { useEffect, useRef } from 'react';
import type { TerminalSessionId, TerminalSessionInfo } from '@shared/terminal';
import type { WorkspaceId, WorkspaceInfo } from '@shared/workspace';
import { titleForTask } from './task-title';

interface Named {
  readonly sessionId: TerminalSessionId;
  /** The name the workspace took from the task's first words. */
  readonly name: string;
  readonly prompt: string;
}

/**
 * A workspace started on a task is named from the task's first words, which rarely name the
 * work. Its agent soon titles the task in a few words, and the workspace takes that title, unless
 * the developer has named it meanwhile. Once renamed, the name is the developer's to change.
 */
export function useTaskTitles(
  workspaces: readonly WorkspaceInfo[],
  sessions: readonly TerminalSessionInfo[],
): (workspace: WorkspaceInfo, sessionId: TerminalSessionId, prompt: string) => void {
  const waiting = useRef(new Map<WorkspaceId, Named>());

  useEffect(() => {
    for (const [id, named] of waiting.current) {
      const workspace = workspaces.find((candidate) => candidate.id === id);
      const session = sessions.find((candidate) => candidate.id === named.sessionId);
      if (
        !workspace ||
        workspace.archived ||
        workspace.name !== named.name ||
        session?.status.kind !== 'running'
      ) {
        waiting.current.delete(id);
        continue;
      }
      const folder = workspace.path.split(/[\\/]/).at(-1) ?? '';
      const title = titleForTask(session.title, { prompt: named.prompt, folder });
      if (title === undefined) continue;
      waiting.current.delete(id);
      // A name another workspace holds is refused, and the task's name stays.
      if (title !== workspace.name) void window.disnodo.workspaces.rename(id, title);
    }
  }, [workspaces, sessions]);

  return (workspace, sessionId, prompt) => {
    waiting.current.set(workspace.id, { sessionId, name: workspace.name, prompt });
  };
}
