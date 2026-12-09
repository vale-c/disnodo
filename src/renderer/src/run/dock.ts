/** What the dock beside the terminal shows of the work: what changed, its files, or the running app. */
export type PanelTab = 'changes' | 'files' | 'preview';
export const panelTabs: readonly PanelTab[] = ['changes', 'files', 'preview'];

export const tabTitles: Record<PanelTab, string> = {
  changes: 'Changes',
  files: 'Files',
  preview: 'Browser',
};
