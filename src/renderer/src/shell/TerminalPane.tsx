import { PanelLeftOpen, PanelRightOpen, Plus } from 'lucide-react';
import type { TerminalSessionId, TerminalSessionInfo } from '@shared/terminal';
import { shortcutLabel } from '../platform';
import { sessionGlyph, sessionStatusText } from '../terminal/session-state';
import { TerminalView } from '../terminal/TerminalView';
import { Glyph } from '../ui/Glyph';
import { IconButton } from '../ui/IconButton';
import { Kbd } from '../ui/Kbd';
import styles from './TerminalPane.module.css';

interface TerminalPaneProps {
  readonly sessions: readonly TerminalSessionInfo[];
  readonly activeId: TerminalSessionId | undefined;
  readonly focusRequest: number;
  readonly sidebarCollapsed: boolean;
  readonly previewCollapsed: boolean;
  readonly onNewTerminal: () => void;
  readonly onShowSidebar: () => void;
  readonly onShowPreview: () => void;
}

export function TerminalPane({
  sessions,
  activeId,
  focusRequest,
  sidebarCollapsed,
  previewCollapsed,
  onNewTerminal,
  onShowSidebar,
  onShowPreview,
}: TerminalPaneProps) {
  const active = sessions.find((session) => session.id === activeId);
  const newShortcut = shortcutLabel('terminal.new');

  return (
    <section className={styles.pane} aria-label="Terminal">
      <header className={styles.header}>
        {sidebarCollapsed && (
          <IconButton
            label="Show sidebar"
            shortcut={shortcutLabel('sidebar.toggle')}
            onClick={onShowSidebar}
          >
            <PanelLeftOpen />
          </IconButton>
        )}
        {active && (
          <>
            <Glyph state={sessionGlyph(active)} label={sessionStatusText(active)} />
            <span className={styles.title}>{active.title}</span>
          </>
        )}
        <span className={styles.spacer} />
        {sidebarCollapsed && (
          <IconButton label="New terminal" shortcut={newShortcut} onClick={onNewTerminal}>
            <Plus />
          </IconButton>
        )}
        {previewCollapsed && (
          <IconButton
            label="Show preview"
            shortcut={shortcutLabel('preview.toggle')}
            onClick={onShowPreview}
          >
            <PanelRightOpen />
          </IconButton>
        )}
      </header>
      <div className={styles.body}>
        {sessions.map((session) => (
          <TerminalView
            key={session.id}
            sessionId={session.id}
            visible={session.id === activeId}
            focusRequest={focusRequest}
          />
        ))}
        {sessions.length === 0 && (
          <div className={styles.empty}>
            <p className={styles.emptyTitle}>No terminals open</p>
            <button type="button" className={styles.emptyAction} onClick={onNewTerminal}>
              <span>New terminal</span>
              {newShortcut && <Kbd>{newShortcut}</Kbd>}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
