import { useId } from 'react';
import { isAgentId, type AgentId, type AgentInfo } from '@shared/agents';

/** Agents offered as buttons; the rest wait in a list, so the choice stays one glance. */
const shownAgents = 3;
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
        {agents.slice(0, shownAgents).map((agent) => (
          <Button
            key={agent.id}
            onClick={() => {
              onStart(agent.id);
            }}
          >
            {agent.name}
          </Button>
        ))}
        {agents.length > shownAgents && (
          <select
            className={styles.more}
            aria-label="Other agent"
            value=""
            onChange={(event) => {
              const id = event.target.value;
              if (isAgentId(id)) onStart(id);
            }}
          >
            <option value="" disabled>
              {agents.length - shownAgents} more…
            </option>
            {agents.slice(shownAgents).map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.name}
              </option>
            ))}
          </select>
        )}
      </div>
      {agents.length === 0 && (
        <p className={styles.hint}>Agents appear here when your login shell can find them.</p>
      )}
    </>
  );
}
