import { useEffect } from 'react';
import type { AccountsState, AgentAccount, AgentAccounts } from '@shared/accounts';
import { activeAccount } from '@shared/accounts';
import type { AgentId } from '@shared/agents';
import { useLive } from '../live';

/** Undefined until read. Asks once who the accounts are where there is a choice to show. */
export function useAccounts(): AccountsState | undefined {
  useEffect(() => {
    void window.disnodo.accounts.check('several');
  }, []);
  return useLive(
    () => window.disnodo.accounts.state(),
    (changed) => window.disnodo.accounts.onChanged(changed),
  );
}

export function accountsOf(
  state: AccountsState | undefined,
  agent: AgentId | null | undefined,
): AgentAccounts | undefined {
  return state?.agents.find((each) => each.agent === agent);
}

/** Who it is, where the label alone does not say. */
export function identityOf({ named, status }: AgentAccount): string | undefined {
  return named && status?.kind === 'signed-in' ? status.who : undefined;
}

export function needsSignIn(accounts: AgentAccounts | undefined): boolean {
  return accounts !== undefined && activeAccount(accounts).status?.kind === 'signed-out';
}
