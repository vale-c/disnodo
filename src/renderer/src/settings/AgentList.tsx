import { ChevronRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { SettingsChange } from '@shared/ipc';
import {
  agentName,
  agentProvider,
  defaultLaunch,
  type AgentId,
  type AgentInfo,
  type LaunchChoices,
  type ProviderDiagnosis,
  type ProviderReport,
} from '@shared/agents';
import { activeAccount, type AccountsState } from '@shared/accounts';
import { AccountList } from '../accounts/AccountList';
import { accountsOf, needsSignIn, useAccounts } from '../accounts/useAccounts';
import { AgentLogo } from '../ui/AgentLogo';
import { fastHint, LaunchSelects, offersFast } from '../workspace/LaunchChoices';
import { Row, Segmented } from './controls';
import styles from './AgentList.module.css';
import dialogStyles from './SettingsDialog.module.css';

interface AgentListProps {
  readonly agents: readonly AgentInfo[];
  readonly defaultAgent: AgentId | null;
  /** Open first, such as the one that asks for a sign-in. */
  readonly shownAgent: AgentId | undefined;
  readonly launch: Readonly<Partial<Record<AgentId, LaunchChoices>>>;
  readonly saved: Readonly<Partial<Record<AgentId, string>>>;
  readonly onDefault: (id: AgentId) => void;
  readonly onLaunch: (change: NonNullable<SettingsChange['agentLaunch']>) => void;
  readonly onSave: (id: AgentId, text: string) => Promise<string | undefined>;
  readonly onInstall?: ((id: AgentId) => void) | undefined;
  readonly onAgentsChanged: () => void;
}

export function AgentList(props: AgentListProps) {
  const [report, setReport] = useState<ProviderReport>();
  const [open, setOpen] = useState<AgentId | null>(props.shownAgent ?? props.defaultAgent);
  const [showMissing, setShowMissing] = useState(false);
  const [checking, setChecking] = useState(false);
  const accounts = useAccounts();
  useEffect(() => {
    let current = true;
    void window.disnodo.accounts.check('all');
    void window.disnodo.workspaces.diagnoseAgents().then((found) => {
      if (current) setReport(found);
    });
    return () => {
      current = false;
    };
  }, []);
  const checkAgain = async () => {
    setChecking(true);
    try {
      setReport(await window.disnodo.workspaces.diagnoseAgents(true));
      void window.disnodo.accounts.check('all');
      props.onAgentsChanged();
    } catch {
      // Keep the last report; Check again stays available.
    } finally {
      setChecking(false);
    }
  };

  const diagnosis = (id: AgentId) => report?.providers.find((provider) => provider.id === id);
  const missing = report?.providers.filter(({ install }) => install.kind === 'missing') ?? [];
  const missingShown = showMissing || props.agents.length === 0;
  const fixes = missingShown
    ? [...new Set(missing.map(({ install }) => (install.kind === 'missing' ? install.fix : '')))]
    : [];

  return (
    <div className={styles.list} role="list" aria-label="Agents">
      {props.agents.length === 0 && (
        <p className={styles.note}>
          {report ? 'Your login shell finds none of these agents.' : 'Checking installed agents…'}
        </p>
      )}
      {props.agents.map((agent) => (
        <AgentItem
          key={agent.id}
          agent={agent}
          diagnosis={diagnosis(agent.id)}
          accounts={accounts}
          isDefault={agent.id === props.defaultAgent}
          open={open === agent.id}
          onToggle={() => {
            setOpen((now) => (now === agent.id ? null : agent.id));
          }}
          {...props}
        />
      ))}
      {missingShown &&
        missing.map((provider) => (
          <MissingItem key={provider.id} provider={provider} onInstall={props.onInstall} />
        ))}
      {fixes.map((fix) => (
        <p key={fix} className={styles.note}>
          {fix}
        </p>
      ))}
      <div className={styles.footer}>
        {missing.length > 0 && props.agents.length > 0 && (
          <button
            type="button"
            className={styles.toggle}
            aria-expanded={showMissing}
            onClick={() => {
              setShowMissing((shown) => !shown);
            }}
          >
            {showMissing ? 'Hide' : 'Show'} {missing.length} not installed
          </button>
        )}
        <button
          type="button"
          className={styles.toggle}
          disabled={checking || !report}
          onClick={() => void checkAgain()}
        >
          {checking ? 'Checking…' : 'Check again'}
        </button>
      </div>
    </div>
  );
}

function AgentItem(
  props: AgentListProps & {
    agent: AgentInfo;
    diagnosis: ProviderDiagnosis | undefined;
    accounts: AccountsState | undefined;
    isDefault: boolean;
    open: boolean;
    onToggle: () => void;
  },
) {
  const { agent, diagnosis, isDefault, open } = props;
  const [error, setError] = useState<string>();
  const provider = agentProvider(agent.id);
  const choices = props.launch[agent.id] ?? defaultLaunch;
  const install = diagnosis?.install;
  const version =
    install?.kind === 'found'
      ? install.version.kind === 'known'
        ? install.version.text
        : 'Unknown version'
      : undefined;
  const own = accountsOf(props.accounts, agent.id);
  const account = own && activeAccount(own);
  const signedOut = needsSignIn(own);
  const who = signedOut
    ? 'Not signed in'
    : own?.accounts.length !== 1 ||
        account?.named ||
        (account?.status?.kind === 'signed-in' && account.status.who)
      ? account?.label
      : undefined;
  const bodyId = `agent-${agent.id}`;
  return (
    <div className={styles.item} role="listitem" data-open={open || undefined}>
      <button
        type="button"
        className={styles.head}
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={props.onToggle}
      >
        <AgentLogo agent={agent.id} className={styles.logo} />
        <span className={styles.name}>{agent.name}</span>
        {isDefault && <span className={styles.badge}>Default</span>}
        {who && (
          <span className={styles.who} data-attention={signedOut || undefined} title={who}>
            {who}
          </span>
        )}
        {version && <span className={styles.version}>{version}</span>}
        <ChevronRight aria-hidden className={styles.chevron} />
      </button>
      {open && (
        <div className={styles.body} id={bodyId}>
          {own && props.accounts && <AccountList accounts={own} signIn={props.accounts.signIn} />}
          {!isDefault && (
            <Row label="Default agent" hint="New tasks start with it.">
              <button
                type="button"
                className={styles.makeDefault}
                onClick={() => {
                  props.onDefault(agent.id);
                }}
              >
                Make default
              </button>
            </Row>
          )}
          {(provider.model !== undefined || provider.effort !== undefined) && (
            <Row label="Model and effort" hint="Its own default until you pick one.">
              <div className={dialogStyles.launchPair}>
                <LaunchSelects
                  agent={agent}
                  choices={choices}
                  variant="field"
                  onChange={props.onLaunch}
                />
              </div>
            </Row>
          )}
          {offersFast(agent, choices.model) && (
            <Row label="Speed" hint={choices.fast ? fastHint : 'Standard serving.'}>
              <Segmented
                label={`${agent.name} speed`}
                options={[
                  { value: 'standard', label: 'Standard' },
                  { value: 'fast', label: 'Fast' },
                ]}
                value={choices.fast ? 'fast' : 'standard'}
                onChange={(speed) => {
                  props.onLaunch({ id: agent.id, fast: speed === 'fast' });
                }}
              />
            </Row>
          )}
          <Row
            label="Access"
            hint={
              provider.fullAccess
                ? choices.access === 'full'
                  ? 'Edits and runs commands without asking.'
                  : 'Asks as its own settings say.'
                : `${agent.name} has no full access switch; it asks as its own settings say.`
            }
          >
            {provider.fullAccess && (
              <Segmented
                label={`${agent.name} access`}
                options={[
                  { value: 'full', label: 'Full access' },
                  { value: 'ask', label: 'Ask first' },
                ]}
                value={choices.access}
                onChange={(access) => {
                  props.onLaunch({ id: agent.id, access });
                }}
              />
            )}
          </Row>
          <Row label="Extra arguments" hint={error ?? 'Added after the command.'}>
            <ArgsField
              id={agent.id}
              value={props.saved[agent.id] ?? ''}
              onSave={async (each, text) => {
                const failure = await props.onSave(each, text);
                setError(failure);
                return failure;
              }}
            />
          </Row>
          {install?.kind === 'found' && (
            <p className={styles.path} title={install.path}>
              {install.version.kind === 'unknown' ? install.version.reason : install.path}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function MissingItem({
  provider,
  onInstall,
}: {
  provider: ProviderDiagnosis;
  onInstall: ((id: AgentId) => void) | undefined;
}) {
  const command = agentProvider(provider.id).install;
  return (
    <div className={styles.item} role="listitem" data-missing>
      <div className={styles.head}>
        <AgentLogo agent={provider.id} className={styles.logo} />
        <span className={styles.name}>{provider.name}</span>
        {command ? (
          <button
            type="button"
            className={styles.install}
            disabled={!onInstall}
            title={onInstall ? undefined : 'Open a task first: the install runs in its terminal.'}
            onClick={() => {
              onInstall?.(provider.id);
            }}
          >
            Install
          </button>
        ) : (
          <span className={styles.version}>Not found</span>
        )}
      </div>
      <p className={command ? styles.command : styles.missingReason}>
        {command ?? (provider.install.kind === 'missing' ? provider.install.reason : '')}
      </p>
    </div>
  );
}

function ArgsField(props: {
  id: AgentId;
  value: string;
  onSave: (id: AgentId, text: string) => Promise<string | undefined>;
}) {
  const [draft, setDraft] = useState<string>();
  const [invalid, setInvalid] = useState(false);
  const text = draft ?? props.value;
  const save = async () => {
    if (draft === undefined || draft === props.value) return;
    const failure = await props.onSave(props.id, draft);
    setInvalid(failure !== undefined);
    if (!failure) setDraft(undefined);
  };
  return (
    <input
      className={`${dialogStyles.input} ${dialogStyles.argsInput}`}
      aria-label={`${agentName(props.id)} arguments`}
      aria-invalid={invalid || undefined}
      spellCheck={false}
      placeholder="None"
      value={text}
      onChange={(event) => {
        setDraft(event.target.value);
        setInvalid(false);
      }}
      onBlur={() => void save()}
      onKeyDown={(event) => {
        if (event.key === 'Enter') void save();
      }}
    />
  );
}
