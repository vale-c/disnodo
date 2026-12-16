import { PanelLeftOpen, PanelRightOpen, Plus } from 'lucide-react';
import type { ReactNode } from 'react';
import type { AgentId } from '@shared/agents';
import type { TerminalSessionId, TerminalSessionInfo } from '@shared/terminal';
import { SessionAccount } from '../accounts/SessionAccount';
import { shortcutLabel } from '../platform';
import { docketCount, type Docket } from '../workspace/docket';
import { hasScreen } from '../terminal/session-state';
import { TerminalView } from '../terminal/TerminalView';
import { Glyph } from '../ui/Glyph';
import { IconButton } from '../ui/IconButton';
import { PaletteButton } from './PaletteButton';
import { DocketButton } from './RequestButtons';
import styles from './TerminalPane.module.css';

interface TerminalPaneProps {
  /** Every session, so each keeps its screen while another workspace shows. */
  readonly sessions: readonly TerminalSessionInfo[];
  readonly activeId: TerminalSessionId | undefined;
  readonly context: string | undefined;
  readonly sessionContext: string | undefined;
  readonly focusRequest: number;
  readonly docket: Docket;
  readonly onNext: () => void;
  readonly onFocusTerminal: () => void;
  readonly onOpenPalette: () => void;
  readonly onOpenLink: (address: string) => void;
  readonly sidebarCollapsed: boolean;
  readonly previewCollapsed: boolean;
  /** What waits in the closed dock: changed files, and whether a page is running. */
  readonly dockHint: { readonly changes: number; readonly page: boolean };
  readonly onNewTerminal: (() => void) | undefined;
  /** Offered once a session's agent has ended. */
  readonly onReopen: (session: TerminalSessionInfo) => (() => void) | undefined;
  readonly onManageAccounts: (agent: AgentId) => void;
  readonly service?: ReactNode;
  readonly onShowSidebar: () => void;
  readonly onShowPreview: () => void;
  readonly children: ReactNode;
}

export function TerminalPane({
  sessions,
  activeId,
  context,
  sessionContext,
  focusRequest,
  docket,
  onNext,
  onFocusTerminal,
  onOpenPalette,
  onOpenLink,
  sidebarCollapsed,
  previewCollapsed,
  dockHint,
  onNewTerminal,
  onReopen,
  onManageAccounts,
  service,
  onShowSidebar,
  onShowPreview,
  children,
}: TerminalPaneProps) {
  const active = sessions.find((session) => session.id === activeId);
  const count = docketCount(docket);
  const press = (action: () => void) => () => {
    action();
    onFocusTerminal();
  };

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
        {sidebarCollapsed && context && (
          <span className={styles.context} title={context}>
            {context}
          </span>
        )}
        {sidebarCollapsed && sessionContext && (
          <span className={styles.title} title={sessionContext}>
            {sessionContext}
          </span>
        )}
        {sidebarCollapsed && <PaletteButton className={styles.search} onClick={onOpenPalette} />}
        <span className={styles.spacer} />
        <SessionAccount session={active} onManage={onManageAccounts} />
        {count && (
          <DocketButton
            docket={count}
            shortcut={shortcutLabel('request.next')}
            onPress={press(onNext)}
            onHandOffFocus={onFocusTerminal}
          />
        )}
        {service}
        {onNewTerminal && (
          <IconButton
            label="New terminal"
            shortcut={shortcutLabel('terminal.new')}
            onClick={onNewTerminal}
          >
            <Plus />
          </IconButton>
        )}
        {previewCollapsed && (
          <IconButton
            className={styles.showDock}
            label={[
              'Show dock',
              dockHint.changes > 0 &&
                `${dockHint.changes} changed ${dockHint.changes === 1 ? 'file' : 'files'}`,
              dockHint.page && 'page running',
            ]
              .filter(Boolean)
              .join(', ')}
            shortcut={shortcutLabel('preview.toggle')}
            onClick={onShowPreview}
          >
            {dockHint.page && <Glyph state="live" />}
            {dockHint.changes > 0 && <span className={styles.hint}>{dockHint.changes}</span>}
            <PanelRightOpen />
          </IconButton>
        )}
      </header>
      <div className={styles.body}>
        {sessions.filter(hasScreen).map((session) => (
          // A reopened session is a new process to attach to.
          <TerminalView
            key={`${session.id}/${session.startedAt}`}
            sessionId={session.id}
            shown={session.id === activeId}
            focusRequest={focusRequest}
            onOpenLink={onOpenLink}
            agent={session.agent}
            onReopen={onReopen(session)}
          />
        ))}
        {!(active && hasScreen(active)) && children}
      </div>
    </section>
  );
}
