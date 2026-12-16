import type { AgentId } from './agents';

export type AccountId = string & { readonly __brand: 'AccountId' };

/** The sign-in that the agent's own CLI uses outside Disnodo. Disnodo changes nothing about it. */
export const defaultAccount = 'default' as AccountId;

export const accountNameLimit = 60;

/** What the agent's own CLI says about a saved sign-in. Only a request to the provider can prove it still works. */
export type AccountStatus =
  | { readonly kind: 'signed-in'; readonly who?: string; readonly detail?: string }
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'unknown'; readonly reason: string };

export interface AgentAccount {
  readonly id: AccountId;
  /** The developer's name for it, else its identity, else its place. */
  readonly label: string;
  readonly named: boolean;
  readonly status?: AccountStatus;
  readonly checking: boolean;
}

export interface AgentAccounts {
  readonly agent: AgentId;
  /** False when the CLI keeps one sign-in for the whole computer. */
  readonly several: boolean;
  /** New sessions start with it. */
  readonly active: AccountId;
  /** The default first. */
  readonly accounts: readonly [AgentAccount, ...AgentAccount[]];
}

export interface SignIn {
  readonly agent: AgentId;
  readonly account: AccountId;
  readonly adding: boolean;
  readonly state: 'running' | 'checking' | 'failed';
  /** The CLI's own words, with links taken out. */
  readonly output: string;
  readonly link?: string;
  /** It waits for a code from the provider's page. */
  readonly asksCode: boolean;
}

export interface AccountsState {
  readonly agents: readonly AgentAccounts[];
  /** One at a time: some CLIs listen on a fixed local port. */
  readonly signIn: SignIn | null;
}

export function activeAccount(agent: AgentAccounts): AgentAccount {
  return agent.accounts.find(({ id }) => id === agent.active) ?? agent.accounts[0];
}

export function accountStatusText(status: AccountStatus | undefined): string {
  switch (status?.kind) {
    case undefined:
      return 'Checking…';
    case 'signed-in':
      return status.detail ?? 'Signed in';
    case 'signed-out':
      return 'Not signed in';
    case 'unknown':
      return status.reason;
  }
}
