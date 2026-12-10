import { PanelLeftOpen, PanelRightOpen, Plus } from 'lucide-react';
import type { ReactNode } from 'react';
import type { TerminalSessionId, TerminalSessionInfo } from '@shared/terminal';
import { shortcutLabel } from '../platform';
import { docketCount, type Docket } from '../workspace/docket';
import { hasScreen, sessionLine } from '../terminal/session-state';
import { TerminalView } from '../terminal/TerminalView';
import { Glyph } from '../ui/Glyph';
import { IconButton } from '../ui/IconButton';
import { DocketButton } from './RequestButtons';
import styles from './TerminalPane.module.css';

interface TerminalPaneProps {
  /** Every session, so each keeps its screen while another workspace shows. */
  readonly sessions: readonly TerminalSessionInfo[];
  readonly activeId: TerminalSessionId | undefined;
  readonly seen: ReadonlySet<string>;
  readonly context: string | undefined;
  readonly focusRequest: number;
  readonly docket: Docket;
  readonly onNext: () => void;
  readonly onFocusTerminal: () => void;
  readonly onOpenLink: (address: string) => void;
  readonly sidebarCollapsed: boolean;
  readonly previewCollapsed: boolean;
  readonly onNewTerminal: (() => void) | undefined;
  /** Offered once a session's agent has ended. */
  readonly onReopen: (session: TerminalSessionInfo) => (() => void) | undefined;
  readonly service?: ReactNode;
  readonly onShowSidebar: () => void;
  readonly onShowPreview: () => void;
  readonly children: ReactNode;
  readonly footer?: ReactNode;
}

export function TerminalPane({
  sessions,
  activeId,
  context,
  focusRequest,
  docket,
  seen,
  onNext,
  onFocusTerminal,
  onOpenLink,
  sidebarCollapsed,
  previewCollapsed,
  onNewTerminal,
  onReopen,
  service,
  onShowSidebar,
  onShowPreview,
  children,
  footer,
}: TerminalPaneProps) {
  const active = sessions.find((session) => session.id === activeId);
  const activeLine = active && sessionLine(active, seen);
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
        {context && <span className={styles.context}>{context}</span>}
        {active && activeLine && (
          <>
            <Glyph state={activeLine.glyph} label={activeLine.text} />
            <span className={styles.title}>{active.title}</span>
          </>
        )}
        <span className={styles.spacer} />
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
            label="Show dock"
            shortcut={shortcutLabel('preview.toggle')}
            onClick={onShowPreview}
          >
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
      {footer}
    </section>
  );
}
