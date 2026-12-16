import { Menu } from '@base-ui/react/menu';
import { Ellipsis, Plus } from 'lucide-react';
import { useState } from 'react';
import {
  accountNameLimit,
  accountStatusText,
  defaultAccount,
  type AccountsState,
  type AgentAccount,
  type AgentAccounts,
} from '@shared/accounts';
import { agentName, agentProvider } from '@shared/agents';
import type { CommandResult } from '@shared/ipc';
import { Button } from '../ui/Button';
import { IconButton } from '../ui/IconButton';
import { RenameField } from '../ui/RenameField';
import menuStyles from '../ui/RowMenu.module.css';
import { SignInPanel } from './SignInPanel';
import { identityOf } from './useAccounts';
import styles from './Accounts.module.css';

export function AccountList({
  accounts,
  signIn,
}: {
  readonly accounts: AgentAccounts;
  readonly signIn: AccountsState['signIn'];
}) {
  const { agent, several, active } = accounts;
  const [error, setError] = useState<string>();
  const api = window.disnodo.accounts;
  const attempt = (action: Promise<CommandResult<unknown>>) => {
    setError(undefined);
    void action.then((result) => {
      if (!result.ok) setError(result.error);
    });
  };
  const own = signIn?.agent === agent ? signIn : undefined;
  const busy = signIn !== null && signIn.state !== 'failed';
  // An account being added has no identity yet, so its sign-in stands in for it.
  const rows = accounts.accounts.filter(({ id }) => !(own?.adding && own.account === id));
  const choice = rows.length > 1;
  return (
    <section className={styles.accounts} aria-label={`${agentName(agent)} accounts`}>
      <ul className={styles.list}>
        {rows.map((account) => (
          <AccountRow
            key={account.id}
            account={account}
            twin={rows.find((other) => other !== account && sameSignIn(other, account))}
            active={choice && account.id === active}
            onUse={
              choice && account.id !== active
                ? () => {
                    attempt(api.use(agent, account.id));
                  }
                : undefined
            }
            onSignIn={
              busy
                ? undefined
                : () => {
                    attempt(api.signIn(agent, account.id));
                  }
            }
            onRename={(name) => {
              attempt(api.rename(agent, account.id, name));
            }}
            onEnd={() => {
              attempt(
                account.id === defaultAccount ? api.signOut(agent) : api.remove(agent, account.id),
              );
            }}
          />
        ))}
      </ul>
      {own && (
        <SignInPanel
          signIn={own}
          onRetry={() => {
            attempt(api.signIn(agent, own.adding ? null : own.account));
          }}
        />
      )}
      {several && !own && (
        <button
          type="button"
          className={styles.add}
          disabled={busy}
          title={
            signIn && busy ? `Finish the ${agentName(signIn.agent)} sign-in first.` : undefined
          }
          onClick={() => {
            attempt(api.signIn(agent, null));
          }}
        >
          <Plus aria-hidden />
          Add account
        </button>
      )}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <p className={styles.note}>
        {!several
          ? `${agentName(agent)} keeps one sign-in for the whole computer. Sign out to change it; running sessions change too.`
          : choice
            ? 'New sessions use the account you pick. Running ones keep theirs.'
            : `The sign-in that ${agentProvider(agent).commands[0]} uses in any terminal. Added accounts stay in Disnodo.`}
      </p>
    </section>
  );
}

const sameSignIn = ({ status: a }: AgentAccount, { status: b }: AgentAccount) =>
  a?.kind === 'signed-in' &&
  b?.kind === 'signed-in' &&
  a.who !== undefined &&
  a.who === b.who &&
  a.detail === b.detail;

function AccountRow({
  account,
  twin,
  active,
  onUse,
  onSignIn,
  onRename,
  onEnd,
}: {
  readonly account: AgentAccount;
  readonly twin: AgentAccount | undefined;
  readonly active: boolean;
  readonly onUse: (() => void) | undefined;
  readonly onSignIn: (() => void) | undefined;
  readonly onRename: (name: string) => void;
  readonly onEnd: () => void;
}) {
  const [renaming, setRenaming] = useState(false);
  const { label, status } = account;
  const isDefault = account.id === defaultAccount;
  const signedOut = status?.kind === 'signed-out';
  const details = [
    identityOf(account),
    accountStatusText(status),
    twin && `same sign-in as ${twin.label}`,
  ].filter(Boolean);
  return (
    <li className={styles.row} data-active={active || undefined}>
      {renaming ? (
        <RenameField
          label={`Name of ${label}`}
          name={account.named ? label : ''}
          placeholder={label}
          className={styles.rename}
          onCommit={(text) => {
            if (text.trim().length > accountNameLimit) return false;
            onRename(text);
            setRenaming(false);
            return true;
          }}
          onEnd={() => {
            setRenaming(false);
          }}
        />
      ) : (
        <span className={styles.label} title={label}>
          {label}
        </span>
      )}
      <span
        className={styles.detail}
        data-attention={signedOut || undefined}
        title={details.join(' · ')}
      >
        {details.join(' · ')}
      </span>
      <span className={styles.actions}>
        {active && <span className={styles.inUse}>In use</span>}
        {signedOut && (
          <Button
            className={styles.small}
            disabled={!onSignIn}
            onClick={onSignIn}
            aria-label={`Sign in to ${label}`}
          >
            Sign in
          </Button>
        )}
        {onUse && !signedOut && (
          <Button className={styles.small} onClick={onUse} aria-label={`Use ${label}`}>
            Use
          </Button>
        )}
        <Menu.Root>
          <Menu.Trigger
            render={
              <IconButton label={`More for ${label}`}>
                <Ellipsis />
              </IconButton>
            }
          />
          <Menu.Portal>
            <Menu.Positioner className={menuStyles.positioner} align="end" sideOffset={4}>
              <Menu.Popup className={menuStyles.popup}>
                {onUse && signedOut && (
                  <Menu.Item className={menuStyles.item} onClick={onUse}>
                    Use anyway
                  </Menu.Item>
                )}
                <Menu.Item
                  className={menuStyles.item}
                  onClick={() => {
                    setRenaming(true);
                  }}
                >
                  Rename
                </Menu.Item>
                <Menu.Item
                  className={menuStyles.item}
                  disabled={!onSignIn}
                  onClick={() => onSignIn?.()}
                >
                  {signedOut ? 'Sign in' : 'Sign in again…'}
                </Menu.Item>
                {!(isDefault && signedOut) && (
                  <Menu.Item className={menuStyles.item} onClick={onEnd}>
                    {isDefault ? 'Sign out…' : 'Remove…'}
                  </Menu.Item>
                )}
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
      </span>
    </li>
  );
}
