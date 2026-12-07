import { useEffect, useRef, useState } from 'react';
import {
  branchRefusals,
  workspaceNameLimit,
  workspaceSlug,
  type BranchHolder,
  type BranchInfo,
  type ProjectInfo,
  type RecipeStatus,
  type WorkspaceInfo,
} from '@shared/workspace';
import { CommandPalette, type PaletteWords } from '../shell/CommandPalette';
import { Button } from '../ui/Button';
import styles from './Placeholder.module.css';

interface NewWorkspaceProps {
  readonly project: ProjectInfo;
  /** Called when the workspace exists, even if this form was left meanwhile. */
  /** `waited` is false when this form was left before the creation finished. */
  readonly onCreated: (workspace: WorkspaceInfo, waited: boolean) => void;
  readonly onAbandonedFailure: (name: string, error: string) => void;
  /** Absent when there is nothing to go back to. */
  readonly onCancel: (() => void) | undefined;
}

const branchWords: PaletteWords = {
  label: 'Branches',
  placeholder: 'Find a branch',
  list: 'Branches',
  empty: 'No matching branches',
};
const readingWords: PaletteWords = { ...branchWords, empty: 'Reading the branches…' };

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
  /** The list of the project's branches, while one is being chosen. It opens before it is read. */
  const [offered, setOffered] = useState<readonly BranchInfo[] | 'reading'>();
  /** The branch the workspace takes as it is. Without one, a new branch is made. */
  const [existing, setExisting] = useState<BranchInfo>();
  const nameField = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // Whichever branch the form is for, Enter creates from the name field. The button that
  // changed the branch is gone by then, so focus would otherwise be on nothing.
  useEffect(() => {
    nameField.current?.focus();
  }, [existing]);
  const slug = workspaceSlug(name.trim());
  const placeholder = '…';
  // Said here in the runtime's words, before anything is asked of it.
  const refusal = existing?.holder
    ? branchRefusals.checkedOut(existing.name, existing.holder)
    : undefined;

  const chooseBranch = async () => {
    setError(undefined);
    // Open at once: keys typed straight after the press are the search, not keys on the button.
    setOffered('reading');
    const listed = await window.disnodo.workspaces.branches(project.id);
    if (!mounted.current) return;
    if (listed.ok) {
      // Closed meanwhile, it stays closed.
      setOffered((now) => (now === undefined ? now : listed.value));
    } else {
      setOffered(undefined);
      setError(listed.error);
    }
  };

  /** Whether the name is the form's own, taken from the branch, and not one that was typed. */
  const namedForBranch = existing !== undefined && name === nameFor(existing);

  const take = (branch: BranchInfo) => {
    setExisting(branch);
    setError(undefined);
    // A workspace is named for its branch until it is given a name.
    if (name.trim() === '' || namedForBranch) setName(nameFor(branch));
  };

  const submit = async (event: React.SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!slug || pending || refusal) return;
    setPending(true);
    setError(undefined);
    const result = await window.disnodo.workspaces.create(project.id, name, existing?.name);
    setPending(false);
    if (result.ok) onCreated(result.value, mounted.current);
    else if (mounted.current) setError(result.error);
    else onAbandonedFailure(name.trim(), result.error);
  };

  const form = (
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
        ref={nameField}
        className={styles.nameInput}
        aria-label="Workspace name"
        placeholder="What are you working on?"
        value={name}
        maxLength={workspaceNameLimit}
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
        {existing ? (
          <dd>
            <span className={styles.mono}>{existing.name}</span>
            <span className={styles.from}> as it is, at {existing.commit}</span>
          </dd>
        ) : (
          <dd>
            <span className={styles.mono}>{slug || placeholder}</span>
            <span className={styles.from}> from {project.base || 'HEAD'}</span>
          </dd>
        )}
        <dt>Folder</dt>
        <dd className={styles.mono}>
          {project.workspacesDisplayRoot}/{slug || placeholder}
        </dd>
        <dt>Then</dt>
        <dd>{plan(project.recipe)}</dd>
      </dl>
      <div className={styles.actions}>
        <Button
          type="submit"
          variant="primary"
          shortcut="Enter"
          disabled={!slug || pending || refusal !== undefined}
        >
          Create workspace
        </Button>
        {existing ? (
          <Button
            disabled={pending}
            onClick={() => {
              setExisting(undefined);
              setError(undefined);
              if (namedForBranch) setName('');
            }}
          >
            Start a new branch
          </Button>
        ) : (
          <Button disabled={pending} onClick={() => void chooseBranch()}>
            Use an existing branch…
          </Button>
        )}
        {onCancel && (
          <Button variant="quiet" shortcut="Esc" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
      {(refusal ?? error) && (
        <p className={styles.error} role="alert">
          {refusal ?? error}
        </p>
      )}
    </form>
  );

  return (
    <>
      {form}
      {/* Beside the form, not in it: Enter and Escape in the list must not reach the form. It
          is here only while open, so the palette stays the one dialog the window always has. */}
      {offered && (
        <CommandPalette
          open
          words={offered === 'reading' ? readingWords : branchWords}
          commands={(offered === 'reading' ? [] : inOrder(offered)).map((branch) => ({
            id: branch.name,
            title: branch.name,
            note: branch.holder ? heldNote(branch.holder) : branch.commit,
            run: () => {
              take(branch);
            },
          }))}
          onClose={() => {
            setOffered(undefined);
          }}
        />
      )}
    </>
  );
}

/** The name a workspace takes from its branch, no longer than a name can be. */
const nameFor = (branch: BranchInfo) => branch.name.slice(0, workspaceNameLimit);
/** Where a branch is checked out, in the few words the list has room for. */
const heldNote = ({ workspace, displayPath, gone }: BranchHolder) =>
  `in ${workspace?.name ?? displayPath}${gone ? ', folder gone' : ''}`;
/** The branches a workspace can start on first, so Enter takes the latest of them. */
const inOrder = (branches: readonly BranchInfo[]) => [
  ...branches.filter((branch) => branch.holder === null),
  ...branches.filter((branch) => branch.holder !== null),
];

/** What creating the workspace runs, from the recipe as approved. */
function plan(recipe: RecipeStatus): string {
  if (recipe.kind !== 'approved') return 'Nothing runs until you approve the recipe.';
  const { setup, run } = recipe.recipe;
  if (setup && run) return 'Runs setup, then starts the service.';
  if (setup) return 'Runs setup.';
  if (run) return 'Starts the service.';
  return 'Nothing runs: the recipe has no commands.';
}
