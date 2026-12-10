export type PanelTab = 'changes' | 'files' | 'preview' | 'terminal';
export const panelTabs: readonly PanelTab[] = ['changes', 'files', 'preview', 'terminal'];

export const tabTitles: Record<PanelTab, string> = {
  changes: 'Changes',
  files: 'Files',
  preview: 'Browser',
  terminal: 'Terminal',
};
