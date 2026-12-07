import { useId, useState } from 'react';
import type { ProjectInfo, RecipeDraft, WorkspaceInfo } from '@shared/workspace';
import { Button } from '../ui/Button';
import styles from './RunPane.module.css';

interface RecipeFormProps {
  readonly project: ProjectInfo;
  /** The workspace that starts once the recipe is approved, if any. */
  readonly workspace: WorkspaceInfo | undefined;
  /** Set when the user opened an approved recipe to change it. */
  readonly onCancel?: (() => void) | undefined;
  /** The recipe on disk is approved; `start` when the workspace should start now. */
  readonly onApproved: (start: boolean) => void;
}

const blank: RecipeDraft = { setup: '', run: '', files: [] };

function initialDraft(project: ProjectInfo): RecipeDraft {
  switch (project.recipe.kind) {
    case 'missing':
      return project.recipe.suggestion;
    case 'invalid':
      return blank;
    default:
      return project.recipe.recipe;
  }
}

function same(a: RecipeDraft, b: RecipeDraft): boolean {
  return a.setup === b.setup && a.run === b.run && a.files.join('\n') === b.files.join('\n');
}

function intro(project: ProjectInfo): { title: string; body: string } {
  const recipe = project.recipe;
  switch (recipe.kind) {
    case 'missing':
      return {
        title: `How ${project.name} runs`,
        body: 'Suggested from the project’s files. Nothing runs until you approve it.',
      };
    case 'invalid':
      return { title: 'The recipe can’t be read', body: recipe.error };
    case 'unapproved':
      return recipe.changed
        ? {
            title: 'The recipe changed',
            body: 'It changed on disk since you approved it. Review it before it runs again.',
          }
        : {
            title: `How ${project.name} runs`,
            body: 'This project has a recipe. Nothing runs until you approve it.',
          };
    case 'approved':
      return {
        title: `How ${project.name} runs`,
        body: 'Changes apply the next time a workspace starts.',
      };
  }
}

/**
 * The environment recipe, for review before anything runs. Approving the
 * unchanged recipe approves exactly what is on disk; an edited one is saved
 * first, and the save refuses to overwrite a file that changed meanwhile.
 */
export function RecipeForm({ project, workspace, onCancel, onApproved }: RecipeFormProps) {
  const api = window.disnodo.workspaces;
  const id = useId();
  const initial = initialDraft(project);
  const [setup, setSetup] = useState(initial.setup);
  const [run, setRun] = useState(initial.run);
  const [files, setFiles] = useState(initial.files.join('\n'));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const draft: RecipeDraft = {
    setup: setup.trim(),
    run: run.trim(),
    files: files
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean),
  };
  const recipe = project.recipe;
  const approvesAsIs = recipe.kind === 'unapproved' && same(draft, recipe.recipe);
  const editing = recipe.kind === 'approved';
  const { title, body } = intro(project);

  const submit = async (event: React.SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError(undefined);
    const result = approvesAsIs
      ? await api.approveRecipe(project.id, recipe.fingerprint)
      : await api.saveRecipe(project.id, draft, project.recipeRevision);
    setPending(false);
    if (result.ok) onApproved(Boolean(workspace) && !editing);
    else setError(result.error);
  };

  const submitLabel = editing ? 'Save' : workspace ? 'Approve and start' : 'Approve';

  return (
    <form className={styles.recipe} onSubmit={(event) => void submit(event)}>
      <p className={styles.headline}>{title}</p>
      <p className={styles.detail} role={recipe.kind === 'invalid' ? 'alert' : undefined}>
        {body}
      </p>

      <label className={styles.field} htmlFor={`${id}-setup`}>
        <span className={styles.label} data-voice="label">
          Setup
        </span>
        <CommandField id={`${id}-setup`} value={setup} onChange={setSetup} />
        <span className={styles.hint} data-voice="detail">
          Runs in each new workspace, and again when it changes.
        </span>
      </label>

      <label className={styles.field} htmlFor={`${id}-run`}>
        <span className={styles.label} data-voice="label">
          Run
        </span>
        <CommandField id={`${id}-run`} value={run} onChange={setRun} />
        <span className={styles.hint} data-voice="detail">
          Starts the service. <code>PORT</code> holds the workspace’s own port.
        </span>
      </label>

      <label className={styles.field} htmlFor={`${id}-files`}>
        <span className={styles.label} data-voice="label">
          Files
        </span>
        <textarea
          id={`${id}-files`}
          className={styles.input}
          value={files}
          rows={Math.min(Math.max(draft.files.length, 1), 4) + 1}
          spellCheck={false}
          placeholder="none"
          onChange={(event) => {
            setFiles(event.target.value);
          }}
        />
        <span className={styles.hint} data-voice="detail">
          Untracked files copied from {project.displayRoot} into each workspace, one per line.
        </span>
      </label>

      <div className={styles.actions}>
        <Button type="submit" variant="primary" disabled={pending}>
          {submitLabel}
        </Button>
        {onCancel && (
          <Button variant="quiet" disabled={pending} onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <p className={styles.footnote}>{project.displayRoot}/.disnodo/environment.json</p>
    </form>
  );
}

interface CommandFieldProps {
  readonly id: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}

/**
 * A command, wrapped and grown to show all of it: what is approved is never
 * scrolled out of sight. It is one line, so Enter submits, as in a text field.
 */
function CommandField({ id, value, onChange }: CommandFieldProps) {
  return (
    <textarea
      id={id}
      className={`${styles.input} ${styles.command}`}
      value={value}
      rows={1}
      spellCheck={false}
      autoComplete="off"
      placeholder="none"
      onChange={(event) => {
        onChange(event.target.value);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.currentTarget.form?.requestSubmit();
      }}
    />
  );
}
