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
  /** Every session, so each keeps its screen while another workspace is shown. */
  readonly sessions: readonly TerminalSessionInfo[];
  readonly activeId: TerminalSessionId | undefined;
  /** The keys of the needs the developer has seen; the header's line leaves them out. */
  readonly seen: ReadonlySet<string>;
  /** The workspace the pane works in, named in its header. */
  readonly context: string | undefined;
  readonly focusRequest: number;
  readonly docket: Pick<Docket, 'blocked' | 'ready'>;
  readonly onNext: () => void;
  readonly onFocusTerminal: () => void;
  /** The user followed a link in a terminal's output. */
  readonly onOpenLink: (address: string) => void;
  readonly sidebarCollapsed: boolean;
  readonly previewCollapsed: boolean;
  /** Absent when no terminal can open here. */
  readonly onNewTerminal: (() => void) | undefined;
  /** The workspace's service: Run, or where it runs and how to stop it. */
  readonly service?: ReactNode;
  readonly onShowSidebar: () => void;
  readonly onShowPreview: () => void;
  /** Shown when no session is active, or the active one has no screen. */
  readonly children: ReactNode;
  /** Under the terminal, such as the follow-ups for its agent. */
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
          <TerminalView
            key={session.id}
            sessionId={session.id}
            shown={session.id === activeId}
            focusRequest={focusRequest}
            onOpenLink={onOpenLink}
          />
        ))}
        {!(active && hasScreen(active)) && children}
      </div>
      {footer}
    </section>
  );
}
