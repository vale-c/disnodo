import type { AgentId, AgentInfo, WorkspaceInfo } from '@shared/workspace';
import { shortcutLabel } from '../platform';
import { Button } from '../ui/Button';
import styles from './Placeholder.module.css';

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
export function WorkspaceStart({
  workspace,
  agents,
  onStart,
  onRestore,
  onForget,
}: WorkspaceStartProps) {
  const heading = (
    <>
      <h1 className={styles.title} data-voice="label">
        {workspace.name}
      </h1>
      <p className={styles.meta} data-voice="detail">
        {workspace.branch} · {workspace.displayPath}
      </p>
    </>
  );

  if (workspace.archived) {
    return (
      <div className={styles.view}>
        {heading}
        <p className={styles.detail}>
          Archived. Its worktree, branch and files are kept, and nothing runs until you restore it.
        </p>
        <div className={styles.actions}>
          <Button variant="primary" onClick={onRestore}>
            Restore
          </Button>
        </div>
      </div>
    );
  }

  if (workspace.checkout.kind === 'unknown') {
    return (
      <div className={styles.view}>
        {heading}
        <p className={styles.detail}>Disnodo has not been able to check its folder yet.</p>
      </div>
    );
  }

  if (workspace.checkout.kind !== 'ready') {
    return (
      <div className={styles.view}>
        {heading}
        <p className={styles.detail}>
          {workspace.checkout.kind === 'missing'
            ? 'Its folder is gone: it was deleted or moved outside Disnodo, or Git no longer lists it.'
            : 'Creating it was interrupted before Git finished the worktree.'}{' '}
          Forgetting the workspace removes it from Disnodo. The branch {workspace.branch} and any
          files left in its folder stay.
        </p>
        <div className={styles.actions}>
          <Button variant="primary" onClick={onForget}>
            Forget workspace
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.view}>
      {heading}
      <div className={styles.choices} role="group" aria-label="Start a session">
        <Button
          shortcut={shortcutLabel('terminal.new')}
          onClick={() => {
            onStart();
          }}
        >
          Terminal
        </Button>
        {agents.map((agent) => (
          <Button
            key={agent.id}
            onClick={() => {
              onStart(agent.id);
            }}
          >
            {agent.name}
          </Button>
        ))}
      </div>
      {agents.length === 0 && (
        <p className={styles.hint} data-voice="detail">
          Claude Code and Codex appear here when your login shell can find them.
        </p>
      )}
    </div>
  );
}
