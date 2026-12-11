export const panelTabs = ['changes', 'files', 'preview'] as const;
export type PanelTab = (typeof panelTabs)[number];

export const tabTitles: Record<PanelTab, string> = {
  changes: 'Changes',
  files: 'Files',
  preview: 'Browser',
};
