import type { TerminalSessionInfo } from '@shared/terminal';
import { sessionLine } from '../terminal/session-state';
import { Glyph } from '../ui/Glyph';
import { peekMark } from '../workspace/usePeek';
import styles from './PeekFrame.module.css';

interface PeekFrameProps {
  /** The workspace the keyboard is in while the frame is up. */
  readonly workspace: string;
  readonly session: TerminalSessionInfo;
}

/**
 * What surrounds a peeked terminal and names where typing goes. The terminal is not a child: it
 * keeps its place in the terminal pane and is laid over `.body`.
 */
export function PeekFrame({ workspace, session }: PeekFrameProps) {
  const line = sessionLine(session);
  return (
    <aside
      className={styles.frame}
      aria-label={`Peek at ${workspace}`}
      {...{ [peekMark]: 'frame' }}
    >
      <header
        className={styles.header}
        // A press on the header must not take the keyboard out of the terminal below it.
        onMouseDown={(event) => {
          event.preventDefault();
        }}
      >
        <span className={styles.plate}>Peek</span>
        <span className={styles.workspace}>{workspace}</span>
        <Glyph state={line.glyph} label={line.text} />
        <span className={styles.title}>{session.title}</span>
        <span className={styles.spacer} />
        <span className={styles.hint}>
          <kbd>Esc</kbd> back
        </span>
      </header>
      <div className={styles.body} />
    </aside>
  );
}
