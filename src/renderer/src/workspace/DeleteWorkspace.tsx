import { AlertDialog } from '@base-ui/react/alert-dialog';
import { useState } from 'react';
import { currentBranch, type Removal, type WorkspaceInfo } from '@shared/workspace';
import { Button } from '../ui/Button';
import styles from './DeleteWorkspace.module.css';

interface DeleteWorkspaceProps {
  /** The workspace to delete and what deleting it would remove; null when nothing is asked. */
  readonly target: { readonly workspace: WorkspaceInfo; readonly removal: Removal } | null;
  /** `discard` fingerprints the changes the user agreed to lose, null when there are none. */
  readonly onDelete: (workspace: WorkspaceInfo, discard: string | null) => Promise<void>;
  readonly onClose: () => void;
}

/** Asks before a workspace's folder is deleted, naming everything that goes and what stays. */
export function DeleteWorkspace({ target, onDelete, onClose }: DeleteWorkspaceProps) {
  const [busy, setBusy] = useState(false);
  const workspace = target?.workspace;
  const removal = target?.removal;
  const changes = removal?.changes ?? [];
  const locked = removal ? removal.locked !== null : false;
  const files = `${changes.length} ${changes.length === 1 ? 'change' : 'changes'}`;

  const confirm = async () => {
    if (!workspace || locked) return;
    setBusy(true);
    try {
      await onDelete(workspace, changes.length > 0 ? (removal?.fingerprint ?? null) : null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AlertDialog.Root
      open={target !== null}
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className={styles.backdrop} />
        <AlertDialog.Popup className={styles.popup}>
          {workspace && removal && (
            <>
              <AlertDialog.Title className={styles.title}>
                Delete {workspace.name}?
              </AlertDialog.Title>
              <AlertDialog.Description className={styles.body}>
                Deletes <code className={styles.path}>{workspace.displayPath}</code> with everything
                in it, ignored files such as installed dependencies and copied environment files
                included. The branch <code className={styles.path}>{currentBranch(workspace)}</code>{' '}
                and its commits stay.
              </AlertDialog.Description>
              {removal.jobs.length > 0 && (
                <p className={styles.body}>
                  Ends what is running in its terminals:{' '}
                  {new Intl.ListFormat('en').format(removal.jobs)}.
                </p>
              )}
              {removal.locked !== null && (
                <p className={styles.warning} role="alert">
                  Git has this worktree locked
                  {removal.locked ? `: ${removal.locked}` : ''}. Unlock it with{' '}
                  <code className={styles.path}>git worktree unlock</code> to delete it.
                </p>
              )}
              {changes.length > 0 && !locked && (
                <div className={styles.changes}>
                  <p className={styles.warning}>{files} not committed will be lost for good.</p>
                  <ul className={styles.list} aria-label="Uncommitted changes">
                    {changes.map((change) => (
                      <li key={change} className={styles.change}>
                        <span className={styles.status}>{change.slice(0, 2)}</span>
                        <span className={styles.file}>{change.slice(3)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div className={styles.actions}>
                <AlertDialog.Close render={<Button variant="quiet" />} disabled={busy}>
                  Cancel
                </AlertDialog.Close>
                <Button variant="danger" disabled={busy || locked} onClick={() => void confirm()}>
                  {changes.length > 0 ? `Delete and discard ${files}` : 'Delete workspace'}
                </Button>
              </div>
            </>
          )}
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
