import { useCallback, useEffect, useState } from 'react';
import type { EditorChoice } from '@shared/editor';
import type { ProjectInfo, WorkspaceInfo } from '@shared/workspace';
import type { AgentInfo } from '@shared/agents';
import { noEditors } from './actions';

export interface WorkspaceCatalog {
  readonly projects: readonly ProjectInfo[];
  readonly workspaces: readonly WorkspaceInfo[];
}

/**
 * Projects and workspaces, re-queried whenever the runtime reports a change.
 * `refresh` resolves once the catalog includes everything done before it, so
 * a new workspace can be selected without a frame where it is missing.
 */
export function useWorkspaces(): {
  readonly catalog: WorkspaceCatalog | undefined;
  readonly refresh: () => Promise<WorkspaceCatalog>;
} {
  const [catalog, setCatalog] = useState<WorkspaceCatalog>();
  const [refresh] = useState(() => {
    const api = window.disnodo.workspaces;
    let generation = 0;
    return async () => {
      const request = ++generation;
      const [projects, workspaces] = await Promise.all([api.projects(), api.list()]);
      const next = { projects, workspaces };
      // An older answer may arrive after a newer one; only the latest counts.
      if (request === generation) setCatalog(next);
      return next;
    };
  });

  useEffect(() => {
    // A failed refresh keeps the catalog as it was; the next change tries again.
    const update = () => {
      refresh().catch((error: unknown) => {
        console.error('[workspaces] could not refresh', error);
      });
    };
    const stop = window.disnodo.workspaces.onChanged(update);
    update();
    return stop;
  }, [refresh]);

  return { catalog, refresh };
}

/** Agents found on the login shell's PATH. `refresh` looks again, after one was installed. */
export function useAgents(): {
  readonly agents: readonly AgentInfo[];
  readonly refresh: () => void;
} {
  const [agents, setAgents] = useState<readonly AgentInfo[]>([]);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let current = true;
    void window.disnodo.workspaces.agents().then((found) => {
      if (current) setAgents(found);
    });
    return () => {
      current = false;
    };
  }, [version]);
  const refresh = useCallback(() => {
    setVersion((now) => now + 1);
  }, []);
  return { agents, refresh };
}

/**
 * Editors found on the login shell's PATH and the one chosen. `refresh` reads them again, after
 * something here changed the choice.
 */
export function useEditors(): {
  readonly editors: EditorChoice;
  readonly refresh: () => Promise<void>;
} {
  const [editors, setEditors] = useState(noEditors);
  const [refresh] = useState(() => async () => {
    setEditors(await window.disnodo.workspaces.editors());
  });
  useEffect(() => {
    void refresh();
  }, [refresh]);
  return { editors, refresh };
}
