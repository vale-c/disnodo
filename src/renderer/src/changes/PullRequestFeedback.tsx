import { Popover } from '@base-ui/react/popover';
import { useRef, useState } from 'react';
import type { PullRequestFailures, PullRequestReview, WorkspaceId } from '@shared/workspace';
import { Button } from '../ui/Button';
import { formatFailures, formatPullRequestReview } from './review';
import errorStyles from '../run/RunPane.module.css';
import styles from './ChangesView.module.css';

type Feedback =
  | { readonly kind: 'failures'; readonly value: PullRequestFailures }
  | { readonly kind: 'review'; readonly value: PullRequestReview };

type Load =
  | { readonly phase: 'loading' }
  | { readonly phase: 'failed'; readonly error: string }
  | { readonly phase: 'ready'; readonly feedback: Feedback };

interface PullRequestFeedbackProps {
  readonly workspaceId: WorkspaceId;
  readonly kind: Feedback['kind'];
  /** The state word the popover opens from, such as "checks fail". */
  readonly label: string;
  /** Gives the text to the workspace's agent; false when no agent can take it. */
  readonly onSend: (text: string, subject: string) => Promise<boolean>;
}

/**
 * A pull request's state word that opens to what the agent would get: the failed checks with
 * the ends of their logs, or the review comments nobody resolved. Send hands it over.
 */
export function PullRequestFeedback({
  workspaceId,
  kind,
  label,
  onSend,
}: PullRequestFeedbackProps) {
  const api = window.disnodo.workspaces;
  const [open, setOpen] = useState(false);
  const [load, setLoad] = useState<Load>({ phase: 'loading' });
  // Each opening reads afresh; a read an earlier opening started is dropped.
  const reads = useRef(0);

  const read = async () => {
    const at = ++reads.current;
    setLoad({ phase: 'loading' });
    if (kind === 'failures') {
      const result = await api.pullRequestFailures(workspaceId);
      if (at !== reads.current) return;
      setLoad(
        result.ok
          ? { phase: 'ready', feedback: { kind, value: result.value } }
          : { phase: 'failed', error: result.error },
      );
    } else {
      const result = await api.pullRequestReview(workspaceId);
      if (at !== reads.current) return;
      setLoad(
        result.ok
          ? { phase: 'ready', feedback: { kind, value: result.value } }
          : { phase: 'failed', error: result.error },
      );
    }
  };

  const feedback = load.phase === 'ready' ? load.feedback : null;
  const count = !feedback
    ? 0
    : feedback.kind === 'failures'
      ? feedback.value.checks.length
      : feedback.value.threads.length + feedback.value.requests.length;

  const send = async () => {
    if (!feedback || count === 0) return;
    const sent =
      feedback.kind === 'failures'
        ? await onSend(formatFailures(feedback.value), 'the failed checks')
        : await onSend(formatPullRequestReview(feedback.value), 'the pull request’s review');
    if (sent) setOpen(false);
  };

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) void read();
      }}
    >
      <Popover.Trigger className={styles.prState} data-kind={kind}>
        {label}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner className={errorStyles.errorsPositioner} align="start" sideOffset={4}>
          <Popover.Popup className={errorStyles.errorsPopup} aria-busy={load.phase === 'loading'}>
            <Popover.Title className={errorStyles.errorsTitle}>
              {title(kind, load, count)}
            </Popover.Title>
            {load.phase === 'loading' && (
              <p className={styles.feedbackNote}>
                {kind === 'failures' ? 'Reading the failed jobs’ logs…' : 'Reading the review…'}
              </p>
            )}
            {load.phase === 'failed' && (
              <p className={styles.feedbackNote} role="alert">
                {load.error}
              </p>
            )}
            {feedback && count === 0 && (
              <p className={styles.feedbackNote}>
                {feedback.kind === 'failures'
                  ? 'No check fails now.'
                  : 'Every review thread is resolved, and no review requests changes.'}
              </p>
            )}
            {feedback && count > 0 && (
              <ol className={errorStyles.errorsList}>
                {feedback.kind === 'failures'
                  ? feedback.value.checks.map((check, index) => (
                      <li key={index} className={errorStyles.errorsItem}>
                        <span className={styles.feedbackHead}>
                          <span className={styles.feedbackName}>{check.name}</span>
                          <span className={errorStyles.errorsMeta}>{check.conclusion}</span>
                        </span>
                        {check.url && (
                          <span className={errorStyles.errorsMeta}>
                            <span className={errorStyles.errorsSource}>{check.url}</span>
                          </span>
                        )}
                        {check.log !== null && (
                          <pre className={styles.feedbackLog}>{check.log}</pre>
                        )}
                      </li>
                    ))
                  : [
                      ...feedback.value.threads.map((thread, index) => (
                        <li key={`thread-${index}`} className={errorStyles.errorsItem}>
                          <span className={errorStyles.errorsMeta}>
                            <span className={errorStyles.errorsSource}>
                              {thread.line === null ? thread.path : `${thread.path}:${thread.line}`}
                            </span>
                          </span>
                          {thread.comments.map((comment, at) => (
                            <span key={at} className={styles.feedbackComment}>
                              <span className={styles.feedbackName}>{comment.author}</span>{' '}
                              {comment.body}
                            </span>
                          ))}
                        </li>
                      )),
                      ...feedback.value.requests.map((request, index) => (
                        <li key={`request-${index}`} className={errorStyles.errorsItem}>
                          <span className={errorStyles.errorsMeta}>
                            Changes requested by {request.author}
                          </span>
                          <span className={styles.feedbackComment}>{request.body}</span>
                        </li>
                      )),
                    ]}
              </ol>
            )}
            <div className={errorStyles.errorsActions}>
              <Button variant="primary" disabled={count === 0} onClick={() => void send()}>
                {kind === 'failures' ? 'Send failures to agent' : 'Send review to agent'}
              </Button>
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function title(kind: Feedback['kind'], load: Load, count: number): string {
  if (load.phase !== 'ready') return kind === 'failures' ? 'Failed checks' : 'Review';
  if (kind === 'failures') return count === 1 ? '1 check fails' : `${count} checks fail`;
  return count === 1 ? '1 unresolved comment' : `${count} unresolved comments`;
}
