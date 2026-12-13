import { useEffect, useRef, type ReactNode } from 'react';
import { agentName, canResume } from '@shared/agents';
import { needKinds, sessionNeeds, sortNeeds } from '@shared/attention';
import type { TerminalSessionInfo } from '@shared/terminal';
import { Button } from '../ui/Button';
import type { RowAction } from '../ui/RowMenu';
import styles from './Placeholder.module.css';

interface PastSessionNoteProps {
  readonly session: TerminalSessionInfo;
  readonly onClose: () => void;
  readonly onReopen?: (() => void) | undefined;
  readonly moved?: boolean;
  readonly handoff?: RowAction<'handoff'> | undefined;
  readonly children: ReactNode;
}

/** No control takes focus, so a key typed on arrival closes nothing; Enter reopens, which sends nothing. */
export function PastSessionNote({
  session,
  onClose,
  onReopen,
  moved,
  handoff,
  children,
}: PastSessionNoteProps) {
  const needs = sortNeeds(sessionNeeds(session));
  const heading = useRef<HTMLHeadingElement>(null);
  // Focus left on the body is lost to the keyboard and screen readers.
  useEffect(() => {
    if (document.activeElement === document.body) heading.current?.focus();
  }, []);
  return (
    <div
      className={styles.scroll}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' || event.target !== heading.current || !onReopen) return;
        event.preventDefault();
        onReopen();
      }}
    >
      <div className={styles.view}>
        <h1 ref={heading} tabIndex={-1} className={styles.title}>
          {session.title}
        </h1>
        <p className={styles.detail}>
          {onReopen
            ? moved
              ? 'Reopen this conversation in the new worktree. Disnodo sends nothing when it reopens.'
              : 'Not running. Reopening brings the conversation back where it left off, without sending anything.'
            : moved
              ? handoff
                ? 'This conversation belongs to the original folder. Review a handoff to carry its saved messages into a new conversation.'
                : 'This conversation belongs to the original folder. Start a new conversation to work in the new worktree.'
              : canResume(session)
                ? 'Not running. Its conversation is kept, to reopen once the task is back.'
                : 'Not running. What it left stays here until you close it.'}
        </p>
        <ul className={styles.needs} aria-label={`Left by ${session.title}`}>
          {needs.map((need, index) => {
            const { level, source, word } = needKinds[need.kind];
            return (
              <li key={index} className={styles.need}>
                <b className={styles.needWord} data-level={level}>
                  {word}
                </b>{' '}
                <span className={styles.needFact} data-source={source}>
                  {need.fact}
                </span>
              </li>
            );
          })}
        </ul>
        <div className={styles.actions}>
          {onReopen && (
            <Button variant="primary" onClick={onReopen}>
              Reopen {session.agent ? agentName(session.agent) : 'agent'}
            </Button>
          )}
          {moved && !onReopen && handoff && (
            <Button variant="primary" onClick={handoff.run}>
              {handoff.title}
            </Button>
          )}
          <Button onClick={onClose}>Close</Button>
        </div>
        {children}
      </div>
    </div>
  );
}
