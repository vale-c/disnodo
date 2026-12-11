import { useCallback, useState } from 'react';
import type { DiffStyle } from '../changes/ChangesView';
import { useStored } from '../useStored';
import type { PanelTab } from './dock';

const diffStyleKey = 'disnodo:diff-style';

export function useDockPreferences() {
  const [dockTabs, setDockTabs] = useStored<Readonly<Record<string, PanelTab>>>(
    localStorage,
    'disnodo:dock-tabs',
    {},
  );
  const [dockWanted, wantDock] = useStored(localStorage, 'disnodo:dock', false);
  const [diffStyle, setDiffStyleState] = useState<DiffStyle>(() =>
    localStorage.getItem(diffStyleKey) === 'split' ? 'split' : 'unified',
  );
  const setDiffStyle = useCallback((style: DiffStyle) => {
    setDiffStyleState(style);
    localStorage.setItem(diffStyleKey, style);
  }, []);
  return { dockTabs, setDockTabs, dockWanted, wantDock, diffStyle, setDiffStyle };
}
