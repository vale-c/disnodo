import { useCallback, useEffect, useMemo, useState } from 'react';
import type { WorkspaceId } from '@shared/workspace';
import type { DiffStyle } from '../changes/ChangesView';
import { useStored } from '../useStored';
import { panelTabs, type PanelTab, type RunView } from './dock';

interface TaskDock {
  readonly open: boolean;
  readonly tab?: PanelTab;
  readonly view?: RunView;
}

type TaskDocks = Partial<Record<WorkspaceId, TaskDock>>;
const diffStyleKey = 'disnodo:diff-style';

function migrateDocks(selected: WorkspaceId | undefined): TaskDocks {
  try {
    const tabs = JSON.parse(localStorage.getItem('disnodo:dock-tabs') ?? '{}') as Record<
      string,
      unknown
    >;
    const docks: TaskDocks = Object.fromEntries(
      Object.entries(tabs).flatMap(([id, value]) => {
        const tab = panelTabs.find((each) => each === value);
        return tab ? [[id, { open: false, tab }]] : [];
      }),
    );
    if (selected && localStorage.getItem('disnodo:dock') === 'true') {
      docks[selected] = { ...docks[selected], open: true };
    }
    return docks;
  } catch {
    return {};
  }
}

export function useDockPreferences(workspace: WorkspaceId | undefined, ready: boolean) {
  const [stored, setDocks] = useStored<TaskDocks | undefined>(
    localStorage,
    'disnodo:task-docks',
    undefined,
  );
  const initial = useMemo(
    () => (ready && !stored ? migrateDocks(workspace) : {}),
    [ready, stored, workspace],
  );
  const docks = stored ?? initial;
  useEffect(() => {
    if (ready && stored === undefined) setDocks((now) => now ?? initial);
  }, [initial, ready, setDocks, stored]);

  const updateDock = (id: WorkspaceId, change: Partial<TaskDock>) => {
    setDocks((now = initial) => ({ ...now, [id]: { open: false, ...now[id], ...change } }));
  };
  const [diffStyle, setDiffStyleState] = useState<DiffStyle>(() =>
    localStorage.getItem(diffStyleKey) === 'split' ? 'split' : 'unified',
  );
  const setDiffStyle = useCallback((style: DiffStyle) => {
    setDiffStyleState(style);
    localStorage.setItem(diffStyleKey, style);
  }, []);
  return { docks, updateDock, diffStyle, setDiffStyle };
}
