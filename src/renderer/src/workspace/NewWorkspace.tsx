import { useEffect, useEffectEvent, useRef, useState } from 'react';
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
import { isAgentId, type AgentId, type AgentInfo, type LaunchChoices } from '@shared/agents';
import { Bot, ChevronDown, GitBranch, Plus, X } from 'lucide-react';
import { CommandPalette, type PaletteWords } from '../shell/CommandPalette';
import { platform } from '../platform';
import { Button } from '../ui/Button';
import { Select, type SelectOption } from '../ui/Select';
import { LaunchSelects, type LaunchChange } from './LaunchChoices';
import { attemptLimit, attemptNames } from './attempts';
import { AgentLogo } from '../ui/AgentLogo';
import styles from './NewWorkspace.module.css';

/** An agent to start in the new workspace, on the task the form describes. */
export interface Task {
  readonly agent: AgentId;
  readonly prompt: string;
}

/** Where a workspace stands among the attempts one prompt started, in the order they start. */
export interface Attempt {
  readonly index: number;
  /** Every attempt's workspace name, the first one's included. */
  readonly names: readonly string[];
}

interface NewWorkspaceProps {
  readonly project: ProjectInfo;
  /** The agents found, and the one the form offers first. */
  readonly agents: readonly AgentInfo[];
  readonly defaultAgent: AgentId | undefined;
  /** Each agent's model and effort, which the form's chips change for good. */
  readonly launch: Readonly<Partial<Record<AgentId, LaunchChoices>>>;
  readonly onLaunchChange: (change: LaunchChange) => void;
  /** Called when the workspace exists, even if this form was left meanwhile. */
  /** `waited` is false when this form was left before the creation finished. */
  readonly onCreated: (
    workspace: WorkspaceInfo,
    waited: boolean,
    task: Task | undefined,
    attempt: Attempt | undefined,
  ) => void;
  readonly onAbandonedFailure: (name: string, error: string) => void;
  /** Absent when there is nothing to go back to. */
  readonly onCancel: (() => void) | undefined;
  /**
   * Leaves the form for the work it came from while the task starts behind it. Absent when
   * there is nothing to go back to.
   */
  readonly onBackground: (() => void) | undefined;
  /** Grows when Start in background is asked for from outside the form, e.g. the palette. */
  readonly backgroundRequest: number;
}

/** Starts the task without leaving the work on screen. */
export const startInBackground = 'Start in background';
const backgroundShortcut = platform === 'darwin' ? '⌘Enter' : 'Ctrl+Enter';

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
  agents,
  defaultAgent,
  launch,
  onLaunchChange,
  onCreated,
  onAbandonedFailure,
  onCancel,
  onBackground,
  backgroundRequest,
}: NewWorkspaceProps) {
  /** The task when an agent is chosen, else the workspace's name. */
  const [text, setText] = useState('');
  /** The agent that starts on the task; null for a workspace with nothing started in it. */
  /** Undefined until one is picked here: the default can arrive after the form opens. */
  const [picked, setAgent] = useState<AgentId | null>();
  const agent = picked === undefined ? (defaultAgent ?? null) : picked;
  /** More agents to send the same task to, each in a workspace of its own. */
  const [more, setMore] = useState<readonly AgentId[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  /** The list of the project's branches, while one is being chosen. It opens before it is read. */
  const [offered, setOffered] = useState<readonly BranchInfo[] | 'reading'>();
  /** The branch the workspace takes as it is. Without one, a new branch is made. */
  const [existing, setExisting] = useState<BranchInfo>();
  const nameField = useRef<HTMLTextAreaElement>(null);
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
  const prompt = agent ? text.trim() : '';
  /** The agents that start on the task, one workspace each. */
  const team: readonly AgentId[] = agent ? [agent, ...more] : [];
  const agentName = (id: AgentId) => agents.find((option) => option.id === id)?.name ?? id;
  const names = agent
    ? existing
      ? [nameFor(existing)]
      : attemptNames(taskName(prompt), team.map(agentName))
    : [text.trim()];
  const name = names[0] ?? '';
  const slug = workspaceSlug(name);
  const chosenAgent = agents.find((option) => option.id === agent);
  const canAdd = agent !== null && !existing && team.length < attemptLimit;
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
  const namedForBranch = !agent && existing !== undefined && text === nameFor(existing);

  const take = (branch: BranchInfo) => {
    setExisting(branch);
    setError(undefined);
    // A workspace is named for its branch until it is given a name. A task names nothing.
    if (!agent && (text.trim() === '' || namedForBranch)) setText(nameFor(branch));
  };

  /** Only a task starts in the background: a bare workspace has nothing to get on with. */
  const background = agent !== null && onBackground !== undefined ? onBackground : undefined;

  const start = async (leave?: () => void) => {
    if (!slug || pending || refusal) return;
    setPending(true);
    setError(undefined);
    const attempts = names.map((each, index) => {
      const starter = team[index];
      return { name: each, task: starter && prompt ? { agent: starter, prompt } : undefined };
    });
    // One at a time, so the attempts sit together in the list in the order they were asked for.
    for (const [index, { name: each, task }] of attempts.entries()) {
      // A task's name is its first words, which another task may share, so it takes a number.
      const creating = window.disnodo.workspaces.create(
        project.id,
        each,
        existing?.name,
        task !== undefined && existing === undefined,
      );
      // The form goes at once; what creating it says arrives as a notice.
      if (index === 0) leave?.();
      const result = await creating;
      if (index === 0) setPending(false);
      // Only the first attempt is shown, and only by a form still waiting for it.
      const waited = index === 0 && mounted.current;
      const attempt = attempts.length > 1 ? { index, names } : undefined;
      if (result.ok) onCreated(result.value, waited, task, attempt);
      else if (waited) {
        // Nothing has started yet, so the form says why and keeps the task.
        setError(result.error);
        return;
      } else onAbandonedFailure(each, result.error);
    }
  };

  const startBackground = useEffectEvent(() => {
    if (background) void start(background);
  });
  const handledRequest = useRef(backgroundRequest);
  useEffect(() => {
    if (backgroundRequest === handledRequest.current) return;
    handledRequest.current = backgroundRequest;
    startBackground();
  }, [backgroundRequest]);

  const agentOptions: SelectOption<AgentId>[] = agents.map((option) => ({
    value: option.id,
    label: option.name,
    mark: <AgentLogo agent={option.id} name={option.name} />,
  }));
  const chosenInfo = agents.find((option) => option.id === agent);

  const form = (
    <form
      className={styles.view}
      aria-label="New task"
      onSubmit={(event) => {
        event.preventDefault();
        void start();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && onCancel) {
          event.preventDefault();
          onCancel();
        }
      }}
    >
      <h1 className={styles.title}>
        New task <span className={styles.in}>in {project.name}</span>
      </h1>
      <div className={styles.composer}>
        <textarea
          ref={nameField}
          className={styles.input}
          aria-label={chosenAgent ? 'Task' : 'Workspace name'}
          placeholder={chosenAgent ? `What should ${chosenAgent.name} do?` : 'Name the workspace'}
          value={text}
          rows={agent ? 3 : 1}
          maxLength={agent ? 32_000 : workspaceNameLimit}
          spellCheck={agent !== null}
          autoComplete="off"
          // The form exists to take this text, so it takes focus when it opens.
          autoFocus
          onChange={(event) => {
            setText(agent ? event.target.value : event.target.value.replace(/\s*\n\s*/g, ' '));
            setError(undefined);
          }}
          onKeyDown={(event) => {
            // Enter starts; Shift+Enter writes a new line into a task; Ctrl+Enter (Cmd+Enter on
            // macOS) starts it in the background.
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
            if (event.shiftKey && agent) return;
            event.preventDefault();
            const command = platform === 'darwin' ? event.metaKey : event.ctrlKey;
            if (command && background) void start(background);
            else event.currentTarget.form?.requestSubmit();
          }}
        />
        <div className={styles.bar}>
          {agents.length > 0 && (
            <Select<AgentId | 'none'>
              label="Agent"
              variant="chip"
              icon={<Bot aria-hidden />}
              value={agent ?? 'none'}
              options={[...agentOptions, { value: 'none', label: 'No agent' }]}
              returnFocus={nameField}
              onChange={(id) => {
                setAgent(isAgentId(id) ? id : null);
                if (!isAgentId(id)) setMore([]);
              }}
            />
          )}
          {chosenInfo && more.length === 0 && (
            <LaunchSelects
              agent={chosenInfo}
              choices={launch[chosenInfo.id]}
              variant="chip"
              onChange={onLaunchChange}
              returnFocus={nameField}
            />
          )}
          {agent !== null &&
            more.map((each, index) => (
              <span key={index} className={styles.also}>
                <Select
                  label={`Agent ${index + 2}`}
                  variant="chip"
                  icon={<Bot aria-hidden />}
                  value={each}
                  disabled={pending}
                  options={agentOptions}
                  returnFocus={nameField}
                  onChange={(id) => {
                    setMore((now) => now.map((was, at) => (at === index ? id : was)));
                  }}
                />
                <button
                  type="button"
                  className={styles.remove}
                  aria-label={`Remove agent ${index + 2}`}
                  title="Remove this agent"
                  disabled={pending}
                  onClick={() => {
                    setMore((now) => now.filter((_, at) => at !== index));
                    nameField.current?.focus();
                  }}
                >
                  <X aria-hidden />
                </button>
              </span>
            ))}
          {canAdd && (
            <button
              type="button"
              className={styles.chip}
              aria-label="Add an agent"
              title="Also send the task to another agent, in a workspace of its own"
              disabled={pending}
              onClick={() => {
                setMore((now) => [...now, team.at(-1) ?? agent]);
                nameField.current?.focus();
              }}
            >
              <Plus aria-hidden />
            </button>
          )}
          {existing ? (
            <button
              type="button"
              className={styles.chip}
              disabled={pending}
              title="Start a new branch instead"
              onClick={() => {
                setExisting(undefined);
                setError(undefined);
                if (namedForBranch) setText('');
              }}
            >
              <GitBranch aria-hidden />
              <span className={styles.chipMono}>{existing.name}</span>
              <X aria-hidden />
            </button>
          ) : (
            <button
              type="button"
              className={styles.chip}
              // A branch can be checked out in one folder, so each attempt makes its own.
              disabled={pending || more.length > 0}
              title={more.length > 0 ? 'Each agent starts a new branch' : 'Use an existing branch'}
              onClick={() => void chooseBranch()}
            >
              <GitBranch aria-hidden />
              New branch from {project.base || 'HEAD'}
              <ChevronDown aria-hidden />
            </button>
          )}
          {/* Together, so a bar too narrow for one line keeps the actions at its end. */}
          <div className={styles.actions}>
            {onCancel && (
              <Button variant="quiet" shortcut="Esc" onClick={onCancel}>
                Cancel
              </Button>
            )}
            {background && (
              <Button
                shortcut={backgroundShortcut}
                disabled={!slug || pending || refusal !== undefined}
                onClick={() => void start(background)}
              >
                {startInBackground}
              </Button>
            )}
            <Button
              type="submit"
              variant="primary"
              shortcut="Enter"
              disabled={!slug || pending || refusal !== undefined}
            >
              {!agent
                ? 'Create workspace'
                : team.length > 1
                  ? `Start ${team.length} attempts`
                  : 'Start task'}
            </Button>
          </div>
        </div>
      </div>
      <div className={styles.facts}>
        {slug && (
          <span className={styles.where}>
            {existing ? (
              <>
                <span className={styles.mono}>{existing.name}</span> as it is, at {existing.commit}
              </>
            ) : names.length > 1 ? (
              <>
                {names.map((each, index) => (
                  <span key={index}>
                    {index > 0 && ', '}
                    <span className={styles.mono}>{workspaceSlug(each)}</span>
                  </span>
                ))}{' '}
                from {project.base || 'HEAD'}
              </>
            ) : (
              <>
                <span className={styles.mono}>{slug}</span> from {project.base || 'HEAD'}
              </>
            )}
            <span className={styles.dot}> in </span>
            <span className={styles.mono}>
              {project.workspacesDisplayRoot}/{names.length > 1 ? '' : slug}
            </span>
          </span>
        )}
        <span>
          {[
            plan(project.recipe),
            team.length > 1
              ? 'Each agent starts on the task in a workspace of its own.'
              : chosenAgent && `${chosenAgent.name} starts on the task.`,
          ]
            .filter(Boolean)
            .join(' ')}
        </span>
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

/** A short name for a workspace, from the first words of its task. */
export function taskName(prompt: string): string {
  const line = (prompt.split('\n').find((each) => each.trim() !== '') ?? '').trim();
  const words = line.replace(/\s+/g, ' ').split(' ');
  let name = '';
  for (const word of words) {
    if (name && (name + ' ' + word).length > 40) break;
    name = name ? `${name} ${word}` : word;
  }
  return name.slice(0, 40).replace(/[\s.,:;!?-]+$/, '');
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

/** What creating the workspace runs, from the recipe as approved; a recipe not set up runs nothing. */
function plan(recipe: RecipeStatus): string {
  if (recipe.kind !== 'approved') return '';
  const { setup, run } = recipe.recipe;
  if (setup && run) return 'Runs setup, then starts the service.';
  if (setup) return 'Runs setup.';
  if (run) return 'Starts the service.';
  return '';
}
