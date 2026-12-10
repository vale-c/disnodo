import { useEffect, useRef, type ReactNode } from 'react';
import { agentName } from '@shared/agents';
import { needKinds, sessionNeeds, sortNeeds } from '@shared/attention';
import type { TerminalSessionInfo } from '@shared/terminal';
import { Button } from '../ui/Button';
import styles from './Placeholder.module.css';

interface PastSessionNoteProps {
  readonly session: TerminalSessionInfo;
  readonly onClose: () => void;
  readonly onResume?: (() => void) | undefined;
  readonly children: ReactNode;
}

/** Stands in for a past session's terminal. No control takes focus, so a key typed on arrival closes nothing. */
export function PastSessionNote({ session, onClose, onResume, children }: PastSessionNoteProps) {
  const needs = sortNeeds(sessionNeeds(session));
  const heading = useRef<HTMLHeadingElement>(null);
  // Focus left on the body is lost to the keyboard and screen readers.
  useEffect(() => {
    if (document.activeElement === document.body) heading.current?.focus();
  }, []);
  return (
    <div className={styles.scroll}>
      <div className={styles.view}>
        <h1 ref={heading} tabIndex={-1} className={styles.title}>
          {session.title}
        </h1>
        <p className={styles.detail}>
          From an earlier run of Disnodo. Its terminal is gone and its screen was not kept.{' '}
          {onResume
            ? 'Resuming starts the agent again on its own record of the conversation.'
            : 'What it left stays here until you close it.'}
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
          {onResume && (
            <Button variant="primary" onClick={onResume}>
              Resume {session.agent ? agentName(session.agent) : 'agent'}
            </Button>
          )}
          <Button onClick={onClose}>Close</Button>
        </div>
        {children}
      </div>
    </div>
  );
}
