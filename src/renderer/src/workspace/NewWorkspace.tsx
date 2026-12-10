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
import { ArrowRight, Bot, ChevronDown, GitBranch, Plus, X } from 'lucide-react';
import { CommandPalette, type PaletteWords } from '../shell/CommandPalette';
import { platform } from '../platform';
import { Button } from '../ui/Button';
import { Select, type SelectOption } from '../ui/Select';
import { LaunchSelects, type LaunchChange } from './LaunchChoices';
import { attemptLimit, attemptNames } from './attempts';
import { AgentLogo } from '../ui/AgentLogo';
import styles from './NewWorkspace.module.css';

export interface Task {
  readonly agent: AgentId;
  readonly prompt: string;
}

export interface Attempt {
  readonly index: number;
  readonly names: readonly string[];
}

interface NewWorkspaceProps {
  readonly project: ProjectInfo;
  readonly agents: readonly AgentInfo[];
  readonly defaultAgent: AgentId | undefined;
  readonly launch: Readonly<Partial<Record<AgentId, LaunchChoices>>>;
  readonly onLaunchChange: (change: LaunchChange) => void;
  readonly onCreated: (
    workspace: WorkspaceInfo,
    waited: boolean,
    task: Task | undefined,
    attempt: Attempt | undefined,
  ) => void;
  readonly onAbandonedFailure: (name: string, error: string) => void;
  readonly onCancel: (() => void) | undefined;
  readonly onBackground: (() => void) | undefined;
  readonly backgroundRequest: number;
}

export const startInBackground = 'Start in background';
// Alt: Ctrl+Enter reads as send elsewhere, and a start is not undone.
const backgroundShortcut = platform === 'darwin' ? '⌥Enter' : 'Alt+Enter';

const branchWords: PaletteWords = {
  label: 'Branches',
  placeholder: 'Find a branch',
  list: 'Branches',
  empty: 'No matching branches',
};
const readingWords: PaletteWords = { ...branchWords, empty: 'Reading the branches…' };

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
  const [text, setText] = useState('');
  const [picked, setAgent] = useState<AgentId | null>();
  const agent = picked === undefined ? (defaultAgent ?? null) : picked;
  const [more, setMore] = useState<readonly AgentId[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [offered, setOffered] = useState<readonly BranchInfo[] | 'reading'>();
  const [existing, setExisting] = useState<BranchInfo>();
  const nameField = useRef<HTMLTextAreaElement>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // Focus the name field again: the branch button that had it is gone.
  useEffect(() => {
    nameField.current?.focus();
  }, [existing]);
  const prompt = agent ? text.trim() : '';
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
  const refusal = existing?.holder
    ? branchRefusals.checkedOut(existing.name, existing.holder)
    : undefined;

  const chooseBranch = async () => {
    setError(undefined);
    // Open at once so keys typed right after the press reach the search.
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

  const namedForBranch = !agent && existing !== undefined && text === nameFor(existing);

  const take = (branch: BranchInfo) => {
    setExisting(branch);
    setError(undefined);
    if (!agent && (text.trim() === '' || namedForBranch)) setText(nameFor(branch));
  };

  const background = agent !== null && onBackground !== undefined ? onBackground : undefined;

  const start = async (leave?: () => void) => {
    if (!slug || pending || refusal) return;
    setPending(true);
    setError(undefined);
    const attempts = names.map((each, index) => {
      const starter = team[index];
      return { name: each, task: starter && prompt ? { agent: starter, prompt } : undefined };
    });
    // Sequential, so the attempts list in order.
    for (const [index, { name: each, task }] of attempts.entries()) {
      const creating = window.disnodo.workspaces.create(project.id, {
        name: each,
        // A task's name is made from its prompt, so it may repeat and a better title may replace it.
        named: task === undefined,
        branch: existing ? { kind: 'existing', name: existing.name } : { kind: 'new' },
      });
      if (index === 0) leave?.();
      const result = await creating;
      if (index === 0) setPending(false);
      const waited = index === 0 && mounted.current;
      const attempt = attempts.length > 1 ? { index, names } : undefined;
      if (result.ok) onCreated(result.value, waited, task, attempt);
      else if (waited) {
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
      <div className={styles.composer}>
        <textarea
          ref={nameField}
          className={styles.input}
          aria-label={chosenAgent ? 'Task' : 'Workspace name'}
          placeholder={
            chosenAgent
              ? `What should ${chosenAgent.name} do in ${project.name}?`
              : `Name a workspace in ${project.name}`
          }
          value={text}
          rows={agent ? 3 : 1}
          maxLength={agent ? 32_000 : workspaceNameLimit}
          spellCheck={agent !== null}
          autoComplete="off"
          autoFocus
          onChange={(event) => {
            setText(agent ? event.target.value : event.target.value.replace(/\s*\n\s*/g, ' '));
            setError(undefined);
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
            if (event.shiftKey && agent) return;
            event.preventDefault();
            if (event.altKey && background) void start(background);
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
          <Button
            type="submit"
            variant="primary"
            className={styles.submit}
            shortcut="Enter"
            title={background ? `Start (Enter) · ${backgroundShortcut} keeps you here` : undefined}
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
      <div className={styles.where}>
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
            // One folder per checked-out branch, so each attempt makes its own.
            disabled={pending || more.length > 0}
            title={more.length > 0 ? 'Each agent starts a new branch' : 'Use an existing branch'}
            onClick={() => void chooseBranch()}
          >
            <GitBranch aria-hidden />
            New branch from {project.base || 'HEAD'}
            <ChevronDown aria-hidden />
          </button>
        )}
        {slug && (
          <span
            className={styles.path}
            title={`${project.workspacesDisplayRoot}/${names.length > 1 ? '' : slug}`}
          >
            {existing ? (
              <>as it is, at {existing.commit}</>
            ) : (
              <>
                <ArrowRight aria-hidden />
                <span>{names.map((each) => workspaceSlug(each)).join(', ')}</span>
              </>
            )}
          </span>
        )}
        {canAdd && (
          <button
            type="button"
            className={styles.chip}
            data-push
            aria-label="Add an agent"
            title="Also send the task to another agent, each in a workspace of its own"
            disabled={pending}
            onClick={() => {
              setMore((now) => [...now, team.at(-1) ?? agent]);
              nameField.current?.focus();
            }}
          >
            <Plus aria-hidden />
            Compare agents
          </button>
        )}
      </div>
      {(plan(project.recipe) || team.length > 1) && (
        <p className={styles.facts}>
          {[
            plan(project.recipe),
            team.length > 1 && 'Each agent starts on the task in a workspace of its own.',
          ]
            .filter(Boolean)
            .join(' ')}
        </p>
      )}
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
      {/* Outside the form so Enter and Escape in the list never reach it. */}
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

const nameFor = (branch: BranchInfo) => branch.name.slice(0, workspaceNameLimit);
const heldNote = ({ workspace, displayPath, gone }: BranchHolder) =>
  `in ${workspace?.name ?? displayPath}${gone ? ', folder gone' : ''}`;
const inOrder = (branches: readonly BranchInfo[]) => [
  ...branches.filter((branch) => branch.holder === null),
  ...branches.filter((branch) => branch.holder !== null),
];

function plan(recipe: RecipeStatus): string {
  if (recipe.kind !== 'approved') return '';
  const { setup, run } = recipe.recipe;
  if (setup && run) return 'Runs setup, then starts the service.';
  if (setup) return 'Runs setup.';
  if (run) return 'Starts the service.';
  return '';
}
