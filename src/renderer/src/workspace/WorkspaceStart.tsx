import type { AgentId, AgentInfo, WorkspaceInfo } from '@shared/workspace';
import { Button } from '../ui/Button';
import { workspaceActionTitles } from './actions';
import styles from './Placeholder.module.css';
import { StartChoices } from './StartChoices';

interface WorkspaceStartProps {
  readonly workspace: WorkspaceInfo;
  readonly agents: readonly AgentInfo[];
  readonly onStart: (agent?: AgentId) => void;
  readonly onRestore: () => void;
  readonly onForget: () => void;
}

/**
 * The centre of a workspace with no session open: what it is, and how to
 * start working in it, or why it cannot be worked in and the way out.
 */
export function WorkspaceStart(props: WorkspaceStartProps) {
  const { workspace } = props;
  return (
    <div className={styles.view}>
      <h1 className={styles.title} data-voice="label">
        {workspace.name}
      </h1>
      <p className={styles.meta} data-voice="detail">
        {workspace.branch} · {workspace.displayPath}
      </p>
      <WorkspaceNext {...props} />
    </div>
  );
}

/**
 * What the workspace offers as it is: the ways to start a session, or why it
 * cannot run one and the way out. `startLabel` is shown above the start
 * choices where something else on screen could be taken for their subject.
 */
export function WorkspaceNext({
  workspace,
  agents,
  onStart,
  onRestore,
  onForget,
  startLabel,
}: WorkspaceStartProps & { readonly startLabel?: string }) {
  if (workspace.archived) {
    return (
      <>
        <p className={styles.detail}>
          Archived. Its worktree, branch and files are kept, and nothing runs until you restore it.
        </p>
        <div className={styles.actions}>
          <Button variant="primary" onClick={onRestore}>
            {workspaceActionTitles.restore}
          </Button>
        </div>
      </>
    );
  }

  if (workspace.checkout.kind === 'unknown') {
    return <p className={styles.detail}>Disnodo has not been able to check its folder yet.</p>;
  }

  if (workspace.checkout.kind !== 'ready') {
    return (
      <>
        <p className={styles.detail}>
          {workspace.checkout.kind === 'missing'
            ? 'Its folder is gone: it was deleted or moved outside Disnodo, or Git no longer lists it.'
            : 'Creating it was interrupted before Git finished the worktree.'}{' '}
          Forgetting the workspace removes it from Disnodo. The branch {workspace.branch} and any
          files left in its folder stay.
        </p>
        <div className={styles.actions}>
          <Button variant="primary" onClick={onForget}>
            {workspaceActionTitles.forget}
          </Button>
        </div>
      </>
    );
  }

  return <StartChoices agents={agents} onStart={onStart} label={startLabel} />;
}
