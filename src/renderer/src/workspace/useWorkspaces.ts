import { useCallback, useEffect, useState } from 'react';
import type { EditorAvailability } from '@shared/editor';
import type { ProjectInfo, WorkspaceInfo } from '@shared/workspace';
import type { AgentInfo } from '@shared/agents';

export interface WorkspaceCatalog {
  readonly projects: readonly ProjectInfo[];
  readonly workspaces: readonly WorkspaceInfo[];
}

/** `refresh` resolves once the catalog includes everything done before it. */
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

export function useEditors(): {
  readonly editors: EditorAvailability;
  readonly refresh: () => Promise<void>;
} {
  const [editors, setEditors] = useState<EditorAvailability>({ found: [], preferred: null });
  const [refresh] = useState(() => {
    let generation = 0;
    return async () => {
      const request = ++generation;
      try {
        const found = await window.disnodo.workspaces.editors();
        if (request === generation) setEditors(found);
      } catch (error) {
        console.error('[editors] could not refresh', error);
      }
    };
  });
  useEffect(() => {
    const update = () => void refresh();
    window.addEventListener('focus', update);
    update();
    return () => {
      window.removeEventListener('focus', update);
    };
  }, [refresh]);
  return { editors, refresh };
}
