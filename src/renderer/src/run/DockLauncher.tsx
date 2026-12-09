import { FileDiff, FolderTree, Globe, SquareTerminal, type LucideIcon } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import type { ChangeSummary, WorkspaceInfo } from '@shared/workspace';
import { LineCounts } from '../changes/ChangesView';
import { Glyph } from '../ui/Glyph';
import { panelTabs, tabTitles, type PanelTab } from './dock';
import type { ToolbarStatus } from './service-status';
import styles from './DockLauncher.module.css';

interface DockLauncherProps {
  readonly workspace: WorkspaceInfo;
  readonly changes: ChangeSummary | undefined;
  /** What the browser would show: the service's page, or why there is none. */
  readonly browser: ToolbarStatus;
  /** The dock's own shell, if one is open. */
  readonly terminal: string | undefined;
  readonly onOpen: (tab: PanelTab) => void;
}

/** The key that opens each tool while the list holds the keyboard. */
const keys: Record<PanelTab, string> = { changes: 'C', files: 'F', preview: 'B', terminal: 'T' };
const icons: Record<PanelTab, LucideIcon> = {
  changes: FileDiff,
  files: FolderTree,
  preview: Globe,
  terminal: SquareTerminal,
};

/**
 * The dock before a view is chosen for the workspace: each tool, with what it would show now.
 * It reads as a list and works as one, and a tool's letter opens it.
 */
export function DockLauncher({ workspace, changes, browser, terminal, onOpen }: DockLauncherProps) {
  const labelId = useId();
  const lines: Record<PanelTab, ReactNode> = {
    changes:
      changes === undefined ? null : changes.fileCount === 0 ? (
        'Nothing changed yet'
      ) : (
        <>
          {changes.fileCount === 1 ? '1 file' : `${changes.fileCount} files`}{' '}
          <LineCounts additions={changes.additions} deletions={changes.deletions} />
        </>
      ),
    files: <span className={styles.mono}>{workspace.branch}</span>,
    preview: (
      <>
        <Glyph state={browser.glyph} label={browser.label} />
        <span className={browser.mono ? styles.mono : undefined}>{browser.text}</span>
      </>
    ),
    terminal: terminal ?? 'A shell beside the work',
  };

  return (
    <div
      className={styles.launcher}
      onKeyDown={(event) => {
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        const tab = panelTabs.find((each) => keys[each] === event.key.toUpperCase());
        if (!tab) return;
        event.preventDefault();
        onOpen(tab);
      }}
    >
      <p className={styles.label} id={labelId}>
        Open
      </p>
      <ul className={styles.list} aria-labelledby={labelId}>
        {panelTabs.map((tab) => {
          const Icon = icons[tab];
          return (
            <li key={tab}>
              <button
                type="button"
                className={styles.item}
                aria-keyshortcuts={keys[tab]}
                onClick={() => {
                  onOpen(tab);
                }}
              >
                <Icon className={styles.icon} aria-hidden />
                <span className={styles.text}>
                  <span className={styles.name}>{tabTitles[tab]}</span>
                  {lines[tab] && <span className={styles.line}>{lines[tab]}</span>}
                </span>
                <kbd className={styles.key}>{keys[tab]}</kbd>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
