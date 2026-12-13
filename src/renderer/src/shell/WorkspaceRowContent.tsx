import type { ReactNode } from 'react';
import { agentName, type AgentId } from '@shared/agents';
import { needKinds, type Need } from '@shared/attention';
import type { ChangeSummary, PullRequestInfo } from '@shared/workspace';
import { AgentLogo } from '../ui/AgentLogo';
import { Glyph } from '../ui/Glyph';
import { needMarks, topNeed, type WorkspaceRow } from '../workspace/workspace-row';
import { PullRequestMark } from './PullRequestMark';
import styles from './Sidebar.module.css';

const maxMarks = 3;

export function WorkspaceRowContent({
  title,
  row,
  needs,
  agent,
  change,
  pullRequest,
}: {
  readonly agent: AgentId | undefined;
  readonly change?: ChangeSummary | undefined;
  readonly pullRequest?: PullRequestInfo | undefined;
  readonly title: ReactNode;
  readonly row: WorkspaceRow;
  readonly needs: readonly Need[];
}) {
  switch (row.kind) {
    case 'archived':
      return (
        <>
          <span className={styles.lead}>
            <Glyph state="idle" label="archived" />
          </span>
          {title}
        </>
      );
    case 'unavailable':
      return (
        <>
          <span className={styles.lead}>
            <Glyph state="unknown" label={row.text || 'not checked'} />
          </span>
          {title}
          {row.text && (
            <span className={styles.detail}>
              <span className={styles.fact}>{row.text}</span>
            </span>
          )}
        </>
      );
    case 'usable': {
      const [top, ...others] = needs;
      const changed = change !== undefined && change.fileCount > 0;
      const hasMeta = changed || Boolean(top) || Boolean(pullRequest) || Boolean(agent);
      const meta = hasMeta && (
        <span className={styles.meta}>
          {top && <NeedMarks needs={needs} />}
          {changed && (
            <span
              className={styles.changes}
              title={`${change.fileCount} ${change.fileCount === 1 ? 'file' : 'files'} changed`}
            >
              {change.additions > 0 && <span data-kind="added">+{change.additions}</span>}
              {change.deletions > 0 && <span data-kind="deleted">−{change.deletions}</span>}
              {change.additions === 0 && change.deletions === 0 && `${change.fileCount}f`}
            </span>
          )}
          {pullRequest && <PullRequestMark pr={pullRequest} />}
          {agent && (
            <span className={styles.agent} role="img" aria-label={agentName(agent)}>
              <AgentLogo agent={agent} />
            </span>
          )}
        </span>
      );
      return (
        <>
          <span className={styles.lead}>
            <Glyph state={row.lead.glyph} label={row.lead.label} />
          </span>
          {title}
          {(hasMeta || row.activity.text !== '' || row.serviceText !== '') && (
            <span className={styles.detail}>
              {top ? (
                <TopNeed need={top} />
              ) : (
                row.activity.text && (
                  <span className={styles.fact} data-source={row.activity.source}>
                    {row.activity.text}
                  </span>
                )
              )}
              {(others.length > 0 || row.serviceText) && (
                <span className={styles.tail}>
                  {others.length > 0 && (
                    <span className={styles.others}>
                      {others[0] && others.length === 1
                        ? `+${needKinds[others[0].kind].word}`
                        : `+${others.length}`}
                    </span>
                  )}
                  {row.serviceText && <span className={styles.service}>{row.serviceText}</span>}
                </span>
              )}
              {meta}
            </span>
          )}
        </>
      );
    }
  }
}

function NeedMarks({ needs }: { readonly needs: readonly Need[] }) {
  const { glyphs, label } = needMarks(needs, maxMarks);
  return (
    <span className={styles.marks} role="img" aria-label={label}>
      {glyphs.map((state, index) => (
        <Glyph key={index} state={state} />
      ))}
    </span>
  );
}

function TopNeed({ need }: { readonly need: Need }) {
  const { level, source, word, fact } = topNeed(need);
  return (
    <>
      <b className={styles.word} data-level={level}>
        {word}
      </b>{' '}
      <span className={styles.fact} data-source={source}>
        {fact}
      </span>
    </>
  );
}
