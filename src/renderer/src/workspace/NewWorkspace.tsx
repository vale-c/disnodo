import { useEffect, useRef, useState } from 'react';
import {
  workspaceSlug,
  type ProjectInfo,
  type RecipeStatus,
  type WorkspaceInfo,
} from '@shared/workspace';
import { Button } from '../ui/Button';
import styles from './Placeholder.module.css';

interface NewWorkspaceProps {
  readonly project: ProjectInfo;
  /** Called when the workspace exists, even if this form was left meanwhile. */
  readonly onCreated: (workspace: WorkspaceInfo) => void;
  /** Called with the reason when creating `name` failed after this form was left. */
  readonly onAbandonedFailure: (name: string, error: string) => void;
  /** Absent when there is nothing to go back to. */
  readonly onCancel: (() => void) | undefined;
}

/** Names a workspace, saying what creating it will make and run. */
export function NewWorkspace({
  project,
  onCreated,
  onAbandonedFailure,
  onCancel,
}: NewWorkspaceProps) {
  const [name, setName] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const slug = workspaceSlug(name.trim());
  const placeholder = '…';

  const submit = async (event: React.SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!slug || pending) return;
    setPending(true);
    setError(undefined);
    const result = await window.disnodo.workspaces.create(project.id, name);
    setPending(false);
    if (result.ok) onCreated(result.value);
    // A form that is gone has nowhere to show its error.
    else if (mounted.current) setError(result.error);
    else onAbandonedFailure(name.trim(), result.error);
  };

  return (
    <form
      className={styles.view}
      aria-label="New workspace"
      onSubmit={(event) => void submit(event)}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && onCancel) {
          event.preventDefault();
          onCancel();
        }
      }}
    >
      <h1 className={styles.title} data-voice="label">
        New workspace in {project.name}
      </h1>
      <input
        className={styles.nameInput}
        aria-label="Workspace name"
        placeholder="What are you working on?"
        value={name}
        maxLength={200}
        spellCheck={false}
        autoComplete="off"
        // The form exists to take this name, so it takes focus when it opens.
        autoFocus
        onChange={(event) => {
          setName(event.target.value);
          setError(undefined);
        }}
      />
      <dl className={styles.plan}>
        <dt>Branch</dt>
        <dd>
          <span className={styles.mono}>{slug || placeholder}</span>
          <span className={styles.from}> from {project.base || 'HEAD'}</span>
        </dd>
        <dt>Folder</dt>
        <dd className={styles.mono}>
          {project.workspacesDisplayRoot}/{slug || placeholder}
        </dd>
        <dt>Then</dt>
        <dd>{plan(project.recipe)}</dd>
      </dl>
      <div className={styles.actions}>
        <Button type="submit" variant="primary" shortcut="Enter" disabled={!slug || pending}>
          Create workspace
        </Button>
        {onCancel && (
          <Button variant="quiet" shortcut="Esc" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

/** What creating the workspace runs, from the recipe as approved. */
function plan(recipe: RecipeStatus): string {
  if (recipe.kind !== 'approved') return 'Nothing runs until you approve the recipe.';
  const { setup, run } = recipe.recipe;
  if (setup && run) return 'Runs setup, then starts the service.';
  if (setup) return 'Runs setup.';
  if (run) return 'Starts the service.';
  return 'Nothing runs: the recipe has no commands.';
}
