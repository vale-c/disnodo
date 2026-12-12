import type { PullRequestInfo } from '@shared/workspace';
import styles from './Sidebar.module.css';

const stageMarks = {
  open: '',
  pending: ' …',
  blocked: ' ✕',
  ready: ' ✓',
  merged: ' merged',
  closed: ' closed',
} as const;

export function PullRequestMark({ pr }: { readonly pr: PullRequestInfo }) {
  const stage =
    pr.state !== 'open'
      ? pr.state
      : pr.checks === 'failing' || pr.review === 'changes requested'
        ? 'blocked'
        : pr.checks === 'pending'
          ? 'pending'
          : pr.review === 'approved' && pr.checks !== 'none'
            ? 'ready'
            : 'open';
  const facts = [
    pr.draft ? 'draft' : pr.state,
    pr.state === 'open' && pr.checks !== 'none' ? `checks ${pr.checks}` : null,
    pr.state === 'open' ? pr.review : null,
  ].filter(Boolean);
  return (
    <span
      className={styles.pullRequest}
      data-stage={stage}
      title={`#${pr.number}: ${facts.join(', ')}`}
    >
      #{pr.number}
      {stageMarks[stage]}
    </span>
  );
}
