import { Dialog } from '@base-ui/react/dialog';
import { ArrowUpRight, RefreshCw, X } from 'lucide-react';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { agentName, type AgentId } from '@shared/agents';
import type {
  AccountCreditActivity,
  AccountTokenActivity,
  AgentUsage,
  QuotaRestriction,
  QuotaWindow,
  UnavailableQuota,
} from '@shared/usage';
import { sessionActionTitles } from '../workspace/actions';
import { Button } from '../ui/Button';
import { IconButton } from '../ui/IconButton';
import styles from './UsageDialog.module.css';

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const currency = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' });
const fullDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const shortDate = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});

const help: Record<AgentId, { source: string; url: string }> = {
  codex: { source: 'Codex App Server', url: 'https://learn.chatgpt.com/docs/app-server' },
  antigravity: {
    source: 'agy usage --json',
    url: 'https://antigravity.google/docs/cli/commands/usage/',
  },
  claude: {
    source: 'Claude Code usage',
    url: 'https://claude.ai/settings/usage',
  },
  grok: {
    source: 'Grok Build usage',
    url: 'https://grok.com/help/models-and-usage/usage-limits',
  },
};

const providerOrder: readonly AgentId[] = ['codex', 'claude', 'grok', 'antigravity'];

const quotaMessage: Record<UnavailableQuota, string> = {
  'missing-cli': 'CLI not installed.',
  'sign-in': 'Sign in with the provider’s CLI to see plan limits.',
  unsupported: 'This CLI version does not expose plan limits.',
  'no-quota': 'The CLI did not report plan limits for this account.',
  'timed-out': 'The CLI took too long to respond.',
  failed: 'Could not read plan limits.',
};

const restrictionMessage: Record<QuotaRestriction, string> = {
  'included-quota-exhausted': 'Included quota exhausted.',
  'workspace-credits-depleted': 'Workspace credits depleted.',
  'workspace-member-credits-depleted': 'Workspace credits depleted. Ask an owner to add credits.',
  'workspace-spend-cap': 'Workspace spend cap reached.',
  'workspace-member-spend-cap': 'Workspace spend cap reached. Ask an owner to raise it.',
  'included-usage-unavailable': 'Included usage unavailable.',
};

interface UsageHandoff {
  readonly agent: AgentId;
  readonly run: () => void;
}

export function UsageDialog({
  open,
  onOpenChange,
  handoff,
}: {
  readonly handoff: UsageHandoff | undefined;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        {open && (
          <>
            <Dialog.Backdrop className={styles.backdrop} />
            <UsagePopup
              handoff={
                handoff && {
                  agent: handoff.agent,
                  run: () => {
                    onOpenChange(false);
                    handoff.run();
                  },
                }
              }
            />
          </>
        )}
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function UsagePopup({ handoff }: { readonly handoff: UsageHandoff | undefined }) {
  const [results, setResults] = useState<readonly AgentUsage[]>();
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [now, setNow] = useState(Date.now);
  const readUsage = useCallback(() => {
    void window.disnodo.usage.read().then(
      (usage) => {
        setResults(usage);
        setNow(Date.now());
        setState('ready');
      },
      () => {
        setState('failed');
      },
    );
  }, []);
  useEffect(() => {
    readUsage();
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 30_000);
    return () => {
      window.clearInterval(timer);
    };
  }, [readUsage]);

  const lastCheck = results && Math.max(...results.map(({ checkedAt }) => checkedAt));
  const status =
    state === 'loading'
      ? 'Checking usage…'
      : state === 'failed'
        ? 'Usage check failed.'
        : lastCheck === undefined
          ? ''
          : `Checked ${new Intl.DateTimeFormat(undefined, { timeStyle: 'short' }).format(lastCheck)}`;

  return (
    <Dialog.Popup className={styles.popup}>
      <header className={styles.header}>
        <Dialog.Title className={styles.title}>Usage</Dialog.Title>
        <span
          className={styles.status}
          role="status"
          title={lastCheck ? fullDate.format(lastCheck) : undefined}
        >
          {status}
        </span>
        <IconButton
          label="Refresh usage"
          aria-disabled={state === 'loading'}
          onClick={() => {
            if (state === 'loading') return;
            setState('loading');
            readUsage();
          }}
        >
          <RefreshCw />
        </IconButton>
        <Dialog.Close
          render={
            <IconButton label="Close usage">
              <X />
            </IconButton>
          }
        />
      </header>
      <div className={styles.body}>
        <Dialog.Description className={styles.description}>
          Plan limits for the default CLI accounts on this computer.
        </Dialog.Description>
        {providerOrder.map((agent) => {
          const result = results?.find((usage) => usage.agent === agent);
          return (
            result && (
              <Provider
                key={agent}
                usage={result}
                now={now}
                onHandoff={handoff?.agent === agent ? handoff.run : undefined}
              />
            )
          );
        })}
        {!results && state === 'failed' && <p className={styles.hint}>Refresh to try again.</p>}
        <details className={styles.billing}>
          <summary>API billing</summary>
          <div className={styles.billingBody}>
            <p className={styles.hint}>See actual API charges in your provider’s console.</p>
            <ExternalLink url="https://platform.openai.com/usage">OpenAI</ExternalLink>
            <ExternalLink url="https://platform.claude.com/cost">Anthropic</ExternalLink>
            <ExternalLink url="https://aistudio.google.com/usage">Google</ExternalLink>
            <ExternalLink url="https://console.x.ai/">xAI</ExternalLink>
          </div>
        </details>
      </div>
    </Dialog.Popup>
  );
}

function Provider({
  usage,
  now,
  onHandoff,
}: {
  readonly usage: AgentUsage;
  readonly now: number;
  readonly onHandoff: (() => void) | undefined;
}) {
  const { agent, quota, tokenActivity, creditActivity } = usage;
  const source = help[agent];
  const detailsTitle =
    agent === 'codex'
      ? 'Account token activity and source'
      : creditActivity
        ? 'Credit activity and source'
        : 'Quota source';
  return (
    <section className={styles.provider} aria-label={agentName(agent)}>
      <h2>{agentName(agent)}</h2>
      {quota.kind === 'available' ? (
        <>
          {quota.restriction && (
            <div className={styles.restricted}>
              <p className={styles.restriction}>{restrictionMessage[quota.restriction]}</p>
              {onHandoff && (
                <Button variant="quiet" onClick={onHandoff}>
                  {sessionActionTitles.handoff}
                </Button>
              )}
            </div>
          )}
          {quota.groups.map((group) => (
            <div className={styles.group} key={group.id}>
              {(group.id !== agent || quota.groups.length > 1) && <h3>{group.name}</h3>}
              {group.windows.map((window) => (
                <WindowRow key={window.id} window={window} now={now} />
              ))}
            </div>
          ))}
        </>
      ) : (
        <p className={styles.hint}>
          {agent === 'antigravity' && quota.reason === 'sign-in' ? (
            <>
              Sign in to the local Antigravity CLI with <code>agy login</code>.
            </>
          ) : (
            quotaMessage[quota.reason]
          )}
        </p>
      )}
      <details className={styles.details}>
        <summary>{detailsTitle}</summary>
        {agent === 'codex' &&
          (tokenActivity ? (
            <TokenActivity data={tokenActivity} />
          ) : (
            <p className={styles.hint}>Account token activity unavailable.</p>
          ))}
        {creditActivity && <CreditActivity data={creditActivity} />}
        <ExternalLink url={source.url}>{source.source}</ExternalLink>
      </details>
    </section>
  );
}

function WindowRow({ window, now }: { readonly window: QuotaWindow; readonly now: number }) {
  const reset = window.resetsAt;
  const past = reset !== undefined && reset <= now;
  const remaining = window.kind === 'measured' ? window.remainingPercent : undefined;
  const visiblePercent =
    remaining !== undefined &&
    (remaining > 0 && remaining < 0.1
      ? '<0.1'
      : remaining < 100 && remaining > 99.9
        ? '>99.9'
        : number.format(remaining));
  return (
    <div className={styles.window}>
      <span>{window.name}</span>
      <span className={styles.track} aria-hidden="true">
        {remaining !== undefined && !past && (
          <span
            className={remaining < 20 ? styles.lowFill : styles.fill}
            style={{ width: `${remaining}%` }}
          />
        )}
      </span>
      <span
        className={styles.reading}
        data-low={remaining !== undefined && remaining < 20 && !past}
      >
        {window.kind === 'disabled'
          ? 'Disabled'
          : window.kind === 'unknown'
            ? 'Unavailable'
            : past
              ? 'Refresh to check'
              : `${visiblePercent}% left`}
      </span>
      <span
        className={styles.reset}
        title={reset === undefined ? undefined : fullDate.format(reset)}
      >
        {reset === undefined
          ? 'Reset not reported'
          : past
            ? 'Reset time passed'
            : `Resets in ${relativeReset(reset - now)}`}
      </span>
    </div>
  );
}

function relativeReset(ms: number): string {
  const minutes = Math.ceil(ms / 60_000);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    return hours % 24 === 0 ? `${days}d` : `${days}d ${hours % 24}h`;
  }
  return minutes % 60 === 0 ? `${hours}h` : `${hours}h ${minutes % 60}m`;
}

function TokenActivity({ data }: { readonly data: AccountTokenActivity }) {
  return (
    <>
      <p className={styles.hint}>Reported across the ChatGPT account.</p>
      <dl className={styles.tokens}>
        {data.lifetimeTokens !== undefined && (
          <>
            <dt>Lifetime tokens</dt>
            <dd>{number.format(data.lifetimeTokens)}</dd>
          </>
        )}
        {data.daily.slice(0, 7).map(({ date, tokens }) => (
          <Fragment key={date}>
            <dt>
              <time dateTime={date}>{shortDate.format(new Date(date))}</time>
            </dt>
            <dd>{number.format(tokens)}</dd>
          </Fragment>
        ))}
      </dl>
    </>
  );
}

function CreditActivity({ data }: { readonly data: AccountCreditActivity }) {
  return (
    <dl className={styles.tokens}>
      {data.onDemandUsedUsd !== undefined && (
        <>
          <dt>On-demand usage</dt>
          <dd>{currency.format(data.onDemandUsedUsd)}</dd>
        </>
      )}
      {data.prepaidBalanceUsd !== undefined && (
        <>
          <dt>Prepaid balance</dt>
          <dd>{currency.format(data.prepaidBalanceUsd)}</dd>
        </>
      )}
    </dl>
  );
}

function ExternalLink({ url, children }: { readonly url: string; readonly children: string }) {
  return (
    <a
      className={styles.link}
      href={url}
      onClick={(event) => {
        event.preventDefault();
        void window.disnodo.openLink(url);
      }}
    >
      {children}
      <ArrowUpRight aria-hidden="true" />
    </a>
  );
}
