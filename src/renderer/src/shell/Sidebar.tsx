import { Plus, X } from 'lucide-react';
import type { WorkspaceSummary } from '@shared/ipc';
import type { TerminalSessionId, TerminalSessionInfo } from '@shared/terminal';
import { shortcutLabel } from '../platform';
import { sessionGlyph, sessionStatusText } from '../terminal/session-state';
import { Glyph } from '../ui/Glyph';
import { IconButton } from '../ui/IconButton';
import { Kbd } from '../ui/Kbd';
import styles from './Sidebar.module.css';

interface SidebarProps {
  readonly workspace: WorkspaceSummary | undefined;
  readonly sessions: readonly TerminalSessionInfo[];
  readonly activeId: TerminalSessionId | undefined;
  readonly onSelect: (id: TerminalSessionId) => void;
  readonly onClose: (id: TerminalSessionId) => void;
  readonly onNewTerminal: () => void;
  readonly onOpenPalette: () => void;
}

export function Sidebar({
  workspace,
  sessions,
  activeId,
  onSelect,
  onClose,
  onNewTerminal,
  onOpenPalette,
}: SidebarProps) {
  const paletteShortcut = shortcutLabel('palette.toggle');
  return (
    <aside className={styles.sidebar}>
      <header className={styles.workspace}>
        <span className={styles.workspaceName}>{workspace?.name ?? ' '}</span>
        <span className={styles.workspacePath} title={workspace?.displayPath}>
          {workspace?.displayPath ?? ' '}
        </span>
      </header>

      <nav className={styles.section} aria-labelledby="sidebar-terminals">
        <div className={styles.sectionHeader}>
          <h2 id="sidebar-terminals" className={styles.sectionTitle}>
            Terminals
          </h2>
          <IconButton
            label="New terminal"
            shortcut={shortcutLabel('terminal.new')}
            onClick={onNewTerminal}
          >
            <Plus />
          </IconButton>
        </div>
        <ul className={styles.list}>
          {sessions.map((session) => {
            const status = sessionStatusText(session);
            const running = session.status.kind === 'running';
            return (
              <li
                key={session.id}
                className={styles.item}
                data-active={session.id === activeId || undefined}
              >
                <button
                  type="button"
                  className={styles.itemButton}
                  aria-current={session.id === activeId ? 'true' : undefined}
                  onClick={() => {
                    onSelect(session.id);
                  }}
                >
                  <Glyph state={sessionGlyph(session)} label={status} />
                  <span className={styles.itemTitle}>{session.title}</span>
                  {!running && <span className={styles.itemStatus}>{status}</span>}
                </button>
                <IconButton
                  className={styles.itemClose}
                  label={`Close ${session.title}`}
                  onClick={() => {
                    onClose(session.id);
                  }}
                >
                  <X />
                </IconButton>
              </li>
            );
          })}
        </ul>
      </nav>

      <footer className={styles.footer}>
        <button type="button" className={styles.paletteHint} onClick={onOpenPalette}>
          <span>Commands</span>
          {paletteShortcut && <Kbd>{paletteShortcut}</Kbd>}
        </button>
      </footer>
    </aside>
  );
}
