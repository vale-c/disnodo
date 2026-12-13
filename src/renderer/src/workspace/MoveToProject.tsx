import { Dialog } from '@base-ui/react/dialog';
import { useState } from 'react';
import type { ProjectId, ProjectInfo, WorkspaceInfo } from '@shared/workspace';
import { Button } from '../ui/Button';
import { Select } from '../ui/Select';
import styles from './HandOff.module.css';

export function MoveToProject({
  workspace,
  projects,
  onClose,
  onMoved,
}: {
  readonly workspace: WorkspaceInfo;
  readonly projects: readonly ProjectInfo[];
  readonly onClose: () => void;
  readonly onMoved: () => void;
}) {
  const [picked, setPicked] = useState<ProjectId>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const options = projects.filter(({ gone }) => !gone);
  const project = options.find(({ id }) => id === picked);
  const move = async () => {
    if (!project || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const result = await window.disnodo.workspaces.moveToProject(workspace.id, project.id);
      if (result.ok) onMoved();
      else setError(result.error);
    } catch {
      setError('Disnodo could not confirm the move. Check the task before trying again.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog.Root
      open
      onOpenChange={(open, details) => {
        if (open) return;
        if (busy) details.cancel();
        else onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className={styles.backdrop} />
        <Dialog.Popup className={styles.popup}>
          <form
            className={styles.form}
            onSubmit={(event) => {
              event.preventDefault();
              void move();
            }}
          >
            <Dialog.Title className={styles.title}>Move {workspace.name} to project</Dialog.Title>
            <Dialog.Description className={styles.detail}>
              Disnodo copies the task files into a new worktree and keeps the original folder at{' '}
              <code>{workspace.displayPath}</code>. Open terminals and their jobs end. Reopen
              supported conversations or use a handoff to start a new one with saved messages.
            </Dialog.Description>
            <Select
              label="Destination project"
              placeholder="Choose a project"
              value={project?.id ?? null}
              options={options.map(({ id, name, displayRoot }) => ({
                value: id,
                label:
                  options.filter((other) => other.name === name).length > 1 ? displayRoot : name,
              }))}
              onChange={setPicked}
              disabled={busy}
            />
            {error && (
              <p className={styles.detail} role="alert">
                {error}
              </p>
            )}
            <div className={styles.actions}>
              <Dialog.Close render={<Button variant="quiet" shortcut="Esc" disabled={busy} />}>
                Cancel
              </Dialog.Close>
              <Button type="submit" variant="primary" disabled={busy || !project}>
                {busy ? 'Moving…' : 'Move to project'}
              </Button>
            </div>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
