import { useId } from 'react';
import type { AgentId, AgentInfo } from '@shared/workspace';
import { shortcutLabel } from '../platform';
import { Button } from '../ui/Button';
import styles from './Placeholder.module.css';

interface StartChoicesProps {
  readonly agents: readonly AgentInfo[];
  readonly onStart: (agent?: AgentId) => void;
  /** Said above the choices, and their name, when given. */
  readonly label: string | undefined;
}

/** The ways to start a session in a workspace that can run one. */
export function StartChoices({ agents, onStart, label }: StartChoicesProps) {
  const labelId = useId();
  return (
    <>
      {label && (
        <p id={labelId} className={styles.startLabel}>
          {label}
        </p>
      )}
      <div
        className={styles.choices}
        role="group"
        aria-label={label ? undefined : 'Start a session'}
        aria-labelledby={label ? labelId : undefined}
      >
        <Button
          shortcut={shortcutLabel('terminal.new')}
          onClick={() => {
            onStart();
          }}
        >
          Terminal
        </Button>
        {agents.map((agent) => (
          <Button
            key={agent.id}
            onClick={() => {
              onStart(agent.id);
            }}
          >
            {agent.name}
          </Button>
        ))}
      </div>
      {agents.length === 0 && (
        <p className={styles.hint} data-voice="detail">
          Claude Code and Codex appear here when your login shell can find them.
        </p>
      )}
    </>
  );
}
