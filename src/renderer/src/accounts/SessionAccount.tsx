import { defaultAccount } from '@shared/accounts';
import { agentName, type AgentId } from '@shared/agents';
import { sessionNeeds } from '@shared/attention';
import type { TerminalSessionInfo } from '@shared/terminal';
import { Button } from '../ui/Button';
import { accountsOf, useAccounts } from './useAccounts';
import styles from './Accounts.module.css';

/** Which account the session on screen runs as, where there is more than one. */
export function SessionAccount({
  session,
  onManage,
}: {
  readonly session: TerminalSessionInfo | undefined;
  readonly onManage: (agent: AgentId) => void;
}) {
  const accounts = accountsOf(useAccounts(), session?.agent);
  if (!session?.agent || !accounts) return null;
  const { agent } = session;
  const own = accounts.accounts.find(({ id }) => id === (session.account ?? defaultAccount));
  const several = accounts.accounts.length > 1 || !own;
  const signIn = sessionNeeds(session).some(({ kind }) => kind === 'sign-in');
  const label = own?.label ?? 'Removed account';
  return (
    <>
      {several && (
        <span className={styles.session} title={`${agentName(agent)} runs as ${label}`}>
          {label}
        </span>
      )}
      {signIn && (
        <Button
          variant="quiet"
          title={`${agentName(agent)} asks for a sign-in`}
          onClick={() => {
            onManage(agent);
          }}
        >
          Sign in…
        </Button>
      )}
    </>
  );
}
