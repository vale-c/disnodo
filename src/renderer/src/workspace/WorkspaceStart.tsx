import type { WorkspaceInfo } from '@shared/workspace';
import type { AgentId, AgentInfo } from '@shared/agents';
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

export function WorkspaceStart(props: WorkspaceStartProps) {
  const { workspace } = props;
  return (
    <div className={styles.view}>
      <h1 className={styles.title}>{workspace.name}</h1>
      <p className={styles.meta}>
        {workspace.branch} · {workspace.displayPath}
      </p>
      <WorkspaceNext {...props} />
    </div>
  );
}

/** `startLabel` names the subject of the start choices where something else on screen could be mistaken for it. */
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
