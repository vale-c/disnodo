import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import { agentName, type AgentId } from '@shared/agents';
import type {
  AccountCreditActivity,
  AccountTokenActivity,
  QuotaGroup,
  QuotaRestriction,
  QuotaWindow,
  UnavailableQuota,
  UsageReading,
} from '@shared/usage';
import { AgentLogo } from '../ui/AgentLogo';
import { Button } from '../ui/Button';
import { sessionActionTitles } from '../workspace/actions';
import { ExternalLink } from './ExternalLink';
import {
  compactNumber,
  currency,
  fullDate,
  number,
  percentLeft,
  relativeReset,
  shortDate,
  timeOfDay,
} from './format';
import styles from './UsageDialog.module.css';

const help: Record<AgentId, { source: string; url: string }> = {
  codex: { source: 'Codex App Server', url: 'https://learn.chatgpt.com/docs/app-server' },
  antigravity: {
    source: 'agy usage --json',
    url: 'https://antigravity.google/docs/cli/commands/usage/',
  },
  claude: { source: 'Claude Code usage', url: 'https://claude.ai/settings/usage' },
  grok: {
    source: 'Grok Build usage',
    url: 'https://grok.com/help/models-and-usage/usage-limits',
  },
};

/** Rows per group that each agent usually reports, so its quota lands where the skeleton was. */
const usualRows: Record<AgentId, readonly number[]> = {
  codex: [2],
  claude: [3],
  grok: [1],
  antigravity: [2, 2],
};

const quotaMessage: Record<UnavailableQuota, string> = {
  'missing-cli': 'CLI not installed.',
  'sign-in': 'Not signed in, or the sign-in ended.',
  unsupported: 'This CLI version does not expose plan limits.',
  'no-quota': 'The CLI did not report plan limits for this account.',
  'timed-out': 'The CLI took too long to respond. Refresh to try again.',
  failed: 'Could not read plan limits. Refresh to try again.',
};

const restrictionMessage: Record<QuotaRestriction, string> = {
  'included-quota-exhausted': 'Included quota exhausted.',
  'workspace-credits-depleted': 'Workspace credits depleted.',
  'workspace-member-credits-depleted': 'Workspace credits depleted. Ask an owner to add credits.',
  'workspace-spend-cap': 'Workspace spend cap reached.',
  'workspace-member-spend-cap': 'Workspace spend cap reached. Ask an owner to raise it.',
  'included-usage-unavailable': 'Included usage unavailable.',
};

export function ProviderUsage({
  reading: { agent, checking, usage, refreshFailure },
  now,
  account,
  onHandoff,
  onSignIn,
}: {
  readonly reading: UsageReading;
  /** Where the agent has more than one. */
  readonly account: string | undefined;
  readonly onSignIn: () => void;
  readonly now: number;
  readonly onHandoff: (() => void) | undefined;
}) {
  const [tokensOpen, setTokensOpen] = useState(false);
  const tokens = usage?.tokenActivity;
  return (
    <section
      className={styles.provider}
      aria-label={account ? `${agentName(agent)}, ${account}` : agentName(agent)}
      aria-busy={checking}
      data-checking={checking || !usage ? '' : undefined}
    >
      <div className={styles.heading}>
        <AgentLogo agent={agent} />
        <h2>{agentName(agent)}</h2>
        {account && <span className={styles.account}>{account}</span>}
        <ExternalLink url={help[agent].url} label={`Quota source: ${help[agent].source}`} />
        {usage && refreshFailure && (
          <span className={styles.outdated} title={fullDate.format(usage.checkedAt)}>
            {refreshFailure === 'timed-out' ? 'Refresh timed out' : 'Refresh failed'}, from{' '}
            {timeOfDay.format(usage.checkedAt)}
          </span>
        )}
        {tokens && (
          <button
            type="button"
            className={styles.activity}
            aria-expanded={tokensOpen}
            onClick={() => {
              setTokensOpen((shown) => !shown);
            }}
          >
            {tokens.lifetimeTokens === undefined
              ? 'Token activity'
              : `${compactNumber.format(tokens.lifetimeTokens)} tokens`}
            <ChevronDown aria-hidden="true" />
          </button>
        )}
        {usage?.creditActivity && <CreditActivity data={usage.creditActivity} />}
      </div>
      {!usage ? (
        <Skeleton groups={usualRows[agent]} />
      ) : usage.quota.kind === 'available' ? (
        <>
          {usage.quota.restriction && (
            <div className={styles.restricted}>
              <p>{restrictionMessage[usage.quota.restriction]}</p>
              {onHandoff && (
                <Button variant="quiet" onClick={onHandoff}>
                  {sessionActionTitles.handoff}
                </Button>
              )}
            </div>
          )}
          <Groups agent={agent} groups={usage.quota.groups} now={now} />
        </>
      ) : (
        <div className={styles.unavailable}>
          <p className={styles.hint}>{quotaMessage[usage.quota.reason]}</p>
          {usage.quota.reason === 'sign-in' && (
            <Button variant="quiet" onClick={onSignIn}>
              Sign in…
            </Button>
          )}
        </div>
      )}
      {tokens && tokensOpen && <TokenActivity data={tokens} />}
    </section>
  );
}

/** A limit of one window, such as Claude's for Fable, is a row of its own. Others get a title. */
function Groups({
  agent,
  groups,
  now,
}: {
  readonly agent: AgentId;
  readonly groups: readonly QuotaGroup[];
  readonly now: number;
}) {
  const inline = groups.every(
    ({ id, name, windows }) => id === agent || (windows.length === 1 && name.length <= 10),
  );
  return groups.map(({ id, name, windows }) => (
    <div className={styles.group} key={id}>
      {!inline && id !== agent && <h3>{name}</h3>}
      {windows.map((window) => (
        <WindowRow
          key={window.id}
          window={window}
          model={inline && id !== agent ? name : undefined}
          now={now}
        />
      ))}
    </div>
  ));
}

function Skeleton({ groups }: { readonly groups: readonly number[] }) {
  return (
    <div aria-hidden="true">
      {groups.map((rows, group) => (
        <div className={styles.group} key={group}>
          {groups.length > 1 && (
            <h3>
              <span className={styles.placeholder} style={{ width: '9ch' }} />
            </h3>
          )}
          {Array.from({ length: rows }, (_, row) => (
            <div className={styles.window} key={row}>
              <span className={styles.placeholder} style={{ width: row === 0 ? '3ch' : '6ch' }} />
              <span className={styles.track} />
              <span className={styles.placeholder} style={{ width: '7ch' }} />
              <span className={styles.placeholder} style={{ width: '11ch' }} />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function Bar({ percent }: { readonly percent: number | undefined }) {
  return (
    <span className={styles.track} aria-hidden="true">
      {percent !== undefined && percent > 0 && (
        <span
          className={styles.fill}
          data-full={percent === 100 || undefined}
          style={{ width: `round(${percent}%, 2px)` }}
        />
      )}
    </span>
  );
}

function WindowRow({
  window,
  model,
  now,
}: {
  readonly window: QuotaWindow;
  readonly model: string | undefined;
  readonly now: number;
}) {
  const reset = window.resetsAt;
  const past = reset !== undefined && reset <= now;
  const remaining = window.kind === 'measured' && !past ? window.remainingPercent : undefined;
  const level =
    remaining === undefined || remaining >= 20 ? undefined : remaining > 0 ? 'low' : 'empty';
  return (
    <div className={styles.window} data-level={level}>
      <span className={styles.name}>
        {model ? (
          <>
            {model} <small>{window.name}</small>
          </>
        ) : (
          window.name
        )}
      </span>
      <Bar percent={remaining} />
      <span className={styles.reading}>
        {remaining !== undefined ? (
          <>
            <b>{percentLeft(remaining)}</b> left
          </>
        ) : window.kind === 'disabled' ? (
          'Disabled'
        ) : past ? (
          'Unknown'
        ) : (
          'Unavailable'
        )}
      </span>
      <span
        className={styles.reset}
        title={reset === undefined ? undefined : fullDate.format(reset)}
      >
        {past
          ? 'Reset time passed'
          : reset !== undefined
            ? `Resets in ${relativeReset(reset - now)}`
            : window.kind !== 'disabled' && 'No reset time'}
      </span>
    </div>
  );
}

/** Days are drawn against the busiest of them. */
function TokenActivity({ data }: { readonly data: AccountTokenActivity }) {
  const days = data.daily.slice(0, 7);
  const busiest = Math.max(1, ...days.map(({ tokens }) => tokens));
  return (
    <>
      <dl className={styles.tokens}>
        {data.lifetimeTokens !== undefined && (
          <div>
            <dt>Lifetime tokens</dt>
            <dd>
              <span>{number.format(data.lifetimeTokens)}</span>
            </dd>
          </div>
        )}
        {days.map(({ date, tokens }) => (
          <div key={date}>
            <dt>
              <time dateTime={date}>{shortDate.format(new Date(date))}</time>
            </dt>
            <dd>
              <Bar percent={(tokens / busiest) * 100} />
              <span>{number.format(tokens)}</span>
            </dd>
          </div>
        ))}
      </dl>
      <p className={styles.hint}>
        Tokens used across the ChatGPT account.{' '}
        <span className={styles.scale}>The busiest day fills its bar.</span>
      </p>
    </>
  );
}

function CreditActivity({ data }: { readonly data: AccountCreditActivity }) {
  return (
    <dl className={styles.credits}>
      {data.onDemandUsedUsd !== undefined && (
        <div>
          <dt>On demand</dt>
          <dd>{currency.format(data.onDemandUsedUsd)}</dd>
        </div>
      )}
      {data.prepaidBalanceUsd !== undefined && (
        <div>
          <dt>Prepaid</dt>
          <dd>{currency.format(data.prepaidBalanceUsd)}</dd>
        </div>
      )}
    </dl>
  );
}
