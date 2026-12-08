import { useEffect, useState } from 'react';
import type { ShipState, WorkspaceInfo } from '@shared/workspace';
import { Button } from '../ui/Button';
import { PullRequestFeedback } from './PullRequestFeedback';
import styles from './ChangesView.module.css';

/** How often the branch and its pull request are read while the changes are on screen. */
const shipPollMs = 15_000;

/**
 * The way from reviewed work to a pull request: commit everything, push, open the pull
 * request, then follow its checks and review.
 */
export function ShipBar({
  workspace,
  onFinish,
  onSendToAgent,
}: {
  workspace: WorkspaceInfo;
  onFinish: (action: 'archive' | 'delete') => void;
  /** Types text into the workspace's agent; false when none is running. */
  onSendToAgent: (text: string, subject: string) => Promise<boolean>;
}) {
  const api = window.disnodo.workspaces;
  const [state, setState] = useState<ShipState>();
  /** The developer's own message; until they write one, the commit says what the workspace is called. */
  const [written, setMessage] = useState<string>();
  const message = written ?? workspace.name;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      if (document.visibilityState === 'visible') {
        const result = await api.shipState(workspace.id);
        if (!current) return;
        if (result.ok) setState(result.value);
      }
      if (current) timer = setTimeout(() => void read(), shipPollMs);
    };
    void read();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [api, workspace.id]);

  if (!state?.branch) return null;
  const { uncommitted, ahead, pr, github } = state;
  const openPr = pr?.state === 'open' ? pr : null;
  // Merged with nothing since: the work is done, and the workspace can go.
  const finished = pr?.state === 'merged' && uncommitted === 0 && !(ahead && ahead > 0);
  // Without GitHub the way ends at the push.
  const wantsPr = github.kind === 'ready' && !openPr && !finished;
  const toPush = !finished && (uncommitted > 0 || ahead === null || ahead > 0);
  const label =
    uncommitted > 0
      ? wantsPr
        ? 'Commit and open PR'
        : 'Commit and push'
      : toPush
        ? wantsPr
          ? 'Push and open PR'
          : 'Push'
        : 'Open pull request';
  const needed = toPush || wantsPr;

  const ship = async () => {
    setBusy(true);
    setError(undefined);
    const result = await api.ship(workspace.id, uncommitted > 0 ? message : null);
    setBusy(false);
    if (result.ok) {
      setState(result.value);
      return;
    }
    setError(result.error);
    // A step may have gone through before the one that failed.
    const now = await api.shipState(workspace.id);
    if (now.ok) setState(now.value);
  };

  return (
    <div className={styles.ship} role="region" aria-label="Ship">
      {openPr && (
        <div className={styles.pr} role="group" aria-label={`Pull request #${openPr.number}`}>
          <button
            type="button"
            className={styles.prNumber}
            onClick={() => void window.disnodo.openLink(openPr.url)}
            title={openPr.url}
          >
            #{openPr.number}
          </button>
          {openPr.checks === 'failing' ? (
            <PullRequestFeedback
              workspaceId={workspace.id}
              kind="failures"
              label={checksWords.failing}
              onSend={onSendToAgent}
            />
          ) : (
            <span data-checks={openPr.checks}>{checksWords[openPr.checks]}</span>
          )}
          {openPr.review === 'changes requested' || openPr.review === 'commented' ? (
            <PullRequestFeedback
              workspaceId={workspace.id}
              kind="review"
              label={openPr.review}
              onSend={onSendToAgent}
            />
          ) : (
            openPr.review && <span>{openPr.review}</span>
          )}
          {openPr.draft && <span>draft</span>}
        </div>
      )}
      {pr?.state === 'merged' && <span className={styles.shipNote}>#{pr.number} merged</span>}
      {finished && (
        <>
          <Button
            variant="primary"
            onClick={() => {
              onFinish('archive');
            }}
          >
            Archive workspace
          </Button>
          <Button
            onClick={() => {
              onFinish('delete');
            }}
          >
            Delete…
          </Button>
        </>
      )}
      {github.kind === 'unavailable' && !pr && (
        <span className={styles.shipNote} title={github.reason}>
          No GitHub remote
        </span>
      )}
      {uncommitted > 0 && (
        <input
          className={styles.commitInput}
          aria-label="Commit message"
          value={message}
          spellCheck
          onChange={(event) => {
            setMessage(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !busy) void ship();
          }}
        />
      )}
      {needed && (
        <Button
          variant="primary"
          disabled={busy || (uncommitted > 0 && !message.trim())}
          onClick={() => void ship()}
        >
          {busy ? 'Working…' : label}
        </Button>
      )}
      {error && (
        <p className={styles.shipError} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

const checksWords = {
  passing: 'checks pass',
  failing: 'checks fail',
  pending: 'checks running',
  none: 'no checks',
} as const;
