import { CircleUser } from 'lucide-react';
import type { RefObject } from 'react';
import { accountStatusText, type AgentAccounts } from '@shared/accounts';
import { agentName, type AgentId } from '@shared/agents';
import { Select } from '../ui/Select';
import { needsSignIn } from './useAccounts';
import styles from './Accounts.module.css';

/** Nothing to choose, nothing shown: one working account looks as it did before accounts. */
export function AccountChip({
  accounts,
  onManage,
  onFailed,
  returnFocus,
}: {
  readonly accounts: AgentAccounts | undefined;
  readonly onManage: (agent: AgentId) => void;
  readonly onFailed: (reason: string) => void;
  readonly returnFocus: RefObject<HTMLElement | null>;
}) {
  if (!accounts) return null;
  const { agent } = accounts;
  const manage = () => {
    onManage(agent);
  };
  if (accounts.accounts.length === 1)
    return needsSignIn(accounts) ? (
      <button type="button" className={styles.signInChip} onClick={manage}>
        <CircleUser aria-hidden />
        Sign in
      </button>
    ) : null;
  return (
    <Select<string>
      label={`${agentName(agent)} account`}
      variant="chip"
      yields
      icon={<CircleUser aria-hidden />}
      value={accounts.active}
      options={[
        ...accounts.accounts.map(({ id, label, status }) => ({
          value: id,
          label,
          detail: accountStatusText(status),
        })),
        { value: 'manage', label: 'Manage accounts…' },
      ]}
      returnFocus={returnFocus}
      onChange={(value) => {
        const chosen = accounts.accounts.find(({ id }) => id === value);
        if (!chosen) {
          manage();
          return;
        }
        void window.disnodo.accounts.use(agent, chosen.id).then((used) => {
          if (!used.ok) onFailed(used.error);
        });
      }}
    />
  );
}
