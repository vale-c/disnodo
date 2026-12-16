import { Bot } from 'lucide-react';
import type { RefObject } from 'react';
import type { AgentAccounts } from '@shared/accounts';
import { isAgentId, type AgentId, type AgentInfo, type LaunchChoices } from '@shared/agents';
import { AccountChip } from '../accounts/AccountChip';
import { AgentLogo } from '../ui/AgentLogo';
import { Select } from '../ui/Select';
import { LaunchSelects, type LaunchChange } from './LaunchChoices';

/** Who takes the task and how: the agent, its account, model, effort and speed. */
export function TaskAgent({
  agents,
  agent,
  onAgent,
  accounts,
  onManageAccounts,
  onFailed,
  launch,
  onLaunchChange,
  prompt,
}: {
  readonly agents: readonly AgentInfo[];
  readonly agent: AgentId | null;
  readonly onAgent: (id: AgentId | null) => void;
  readonly accounts: AgentAccounts | undefined;
  readonly onManageAccounts: (agent: AgentId) => void;
  readonly onFailed: (reason: string) => void;
  readonly launch: Readonly<Partial<Record<AgentId, LaunchChoices>>>;
  readonly onLaunchChange: (change: LaunchChange) => void;
  readonly prompt: RefObject<HTMLTextAreaElement | null>;
}) {
  const chosen = agents.find(({ id }) => id === agent);
  return (
    <>
      {agents.length > 0 && (
        <Select<AgentId | 'none'>
          label="Agent"
          variant="chip"
          icon={<Bot aria-hidden />}
          value={agent ?? 'none'}
          options={[
            ...agents.map(({ id, name }) => ({
              value: id,
              label: name,
              mark: <AgentLogo agent={id} />,
            })),
            { value: 'none', label: 'Choose an agent later', short: 'Choose later' },
          ]}
          returnFocus={prompt}
          onChange={(id) => {
            onAgent(isAgentId(id) ? id : null);
          }}
        />
      )}
      {chosen && (
        <>
          <AccountChip
            accounts={accounts}
            onManage={onManageAccounts}
            onFailed={onFailed}
            returnFocus={prompt}
          />
          <LaunchSelects
            agent={chosen}
            choices={launch[chosen.id]}
            variant="chip"
            onChange={onLaunchChange}
            returnFocus={prompt}
          />
        </>
      )}
    </>
  );
}
