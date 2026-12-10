import { Menu } from '@base-ui/react/menu';
import { ChevronDown } from 'lucide-react';
import { useId } from 'react';
import type { AgentId, AgentInfo } from '@shared/agents';

import { shortcutLabel } from '../platform';
import { Button } from '../ui/Button';
import buttonStyles from '../ui/Button.module.css';
import menuStyles from '../ui/RowMenu.module.css';
import { AgentLogo } from '../ui/AgentLogo';
import styles from './Placeholder.module.css';

const shownAgents = 3;

interface StartChoicesProps {
  readonly agents: readonly AgentInfo[];
  readonly onStart: (agent?: AgentId) => void;
  readonly label: string | undefined;
}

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
        aria-label={label ? undefined : 'Start an agent or a terminal'}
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
            <AgentLogo agent={agent.id} name={agent.name} />
            {agent.name}
          </Button>
        ))}
        {agents.length > shownAgents && (
          <Menu.Root>
            <Menu.Trigger className={buttonStyles.button} data-variant="secondary">
              More agents
              <ChevronDown aria-hidden className={styles.moreIcon} />
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Positioner className={menuStyles.positioner} align="start" sideOffset={4}>
                <Menu.Popup className={menuStyles.popup}>
                  {agents.slice(shownAgents).map((agent) => (
                    <Menu.Item
                      key={agent.id}
                      className={menuStyles.item}
                      onClick={() => {
                        onStart(agent.id);
                      }}
                    >
                      <AgentLogo agent={agent.id} name={agent.name} />
                      {agent.name}
                    </Menu.Item>
                  ))}
                </Menu.Popup>
              </Menu.Positioner>
            </Menu.Portal>
          </Menu.Root>
        )}
      </div>
      {agents.length === 0 && (
        <p className={styles.hint}>Agents appear here when your login shell can find them.</p>
      )}
    </>
  );
}
