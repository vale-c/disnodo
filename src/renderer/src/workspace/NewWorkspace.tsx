import { useEffect, useEffectEvent, useRef, useState } from 'react';
import {
  workspaceNameLimit,
  workspaceSlug,
  type BranchInfo,
  type ProjectId,
  type ProjectInfo,
  type RecipeStatus,
  type WorkspaceId,
  type WorkspaceInfo,
} from '@shared/workspace';
import { isAgentId, type AgentId, type AgentInfo, type LaunchChoices } from '@shared/agents';
import { Bot, Plus, X } from 'lucide-react';
import { platform } from '../platform';
import { Button } from '../ui/Button';
import { Select, type SelectOption } from '../ui/Select';
import { LaunchSelects, type LaunchChange } from './LaunchChoices';
import { attemptLimit, attemptNames } from './attempts';
import { AgentLogo } from '../ui/AgentLogo';
import { DestinationPicker } from './Destination';
import { attemptBranches, type Destination } from './destination';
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
  /** The project's own. */
  readonly workspaces: readonly WorkspaceInfo[];
  readonly onGoTo: (id: WorkspaceId) => void;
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

/** Unsent text per project, kept while the developer looks at other work. */
const drafts = new Map<ProjectId, string>();

export function NewWorkspace({
  project,
  workspaces,
  onGoTo,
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
  const [text, setDraft] = useState(() => drafts.get(project.id) ?? '');
  const setText = (next: string) => {
    drafts.set(project.id, next);
    setDraft(next);
  };
  const [picked, setAgent] = useState<AgentId | null>();
  const agent = picked === undefined ? (defaultAgent ?? null) : picked;
  const [more, setMore] = useState<readonly AgentId[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [ownName, setOwnName] = useState('');
  const [destination, setDestination] = useState<Destination>({ kind: 'new' });
  const [branches, setBranches] = useState<readonly BranchInfo[] | 'reading'>('reading');
  const nameField = useRef<HTMLTextAreaElement>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const readBranches = (id: ProjectId) =>
    window.disnodo.workspaces.branches(id).then((listed) => {
      if (!mounted.current) return;
      // A failed read keeps what an earlier one found.
      setBranches((now) => (listed.ok ? listed.value : now === 'reading' ? [] : now));
    });
  // Read ahead, so the picker opens with the list.
  useEffect(() => {
    void readBranches(project.id);
  }, [project.id]);

  const prompt = agent ? text.trim() : '';
  const team: readonly AgentId[] = agent ? [agent, ...more] : [];
  const agentName = (id: AgentId) => agents.find((option) => option.id === id)?.name ?? id;
  const chosenName = agent ? ownName.trim() : text.trim();
  const named = chosenName !== '';
  const names = agent
    ? attemptNames(chosenName || taskName(prompt), team.map(agentName))
    : [chosenName];
  const name = names[0] ?? '';
  const madeUp = workspaceSlug(name);
  const ownBranch = destination.kind === 'new' ? destination.branch : undefined;
  const takenBranches = new Set([
    ...workspaces.map((each) => each.branch),
    ...(branches === 'reading' ? [] : branches.map((each) => each.name)),
  ]);
  // Each attempt's branch, shown before anything is made.
  const ownBranches =
    ownBranch !== undefined && names.length > 1
      ? attemptBranches(ownBranch, names.length, takenBranches)
      : undefined;
  const shownBranches =
    names.length > 1
      ? (ownBranches ??
        names.map((each) => attemptBranches(workspaceSlug(each), 1, takenBranches)[0] ?? ''))
      : undefined;
  const ready = name !== '' && (madeUp !== '' || destination.kind === 'existing' || ownBranch);
  const chosenAgent = agents.find((option) => option.id === agent);
  const canAdd = agent !== null && destination.kind === 'new' && team.length < attemptLimit;

  const background = agent !== null && onBackground !== undefined ? onBackground : undefined;

  const start = async (leave?: () => void) => {
    if (!ready || pending) return;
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
        // A name made from the prompt may repeat, and a better title may replace it.
        named,
        branch:
          destination.kind === 'existing'
            ? { kind: 'existing', name: destination.branch }
            : { kind: 'new', name: ownBranches?.[index] ?? ownBranch, from: destination.from },
      });
      if (index === 0) leave?.();
      const result = await creating;
      if (index === 0) setPending(false);
      if (index === 0 && result.ok) drafts.delete(project.id);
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
            disabled={!ready || pending}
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
        <DestinationPicker
          destination={destination}
          onDestination={(next) => {
            setDestination(next);
            setError(undefined);
          }}
          name={agent ? { value: ownName, onChange: setOwnName } : undefined}
          madeUp={names.length > 1 ? '' : madeUp}
          base={project.base || 'HEAD'}
          branches={branches}
          workspaces={workspaces}
          attemptBranches={shownBranches}
          attempts={names.length}
          disabled={pending}
          onOpen={() => void readBranches(project.id)}
          onGoTo={onGoTo}
          prompt={nameField}
        />
        {canAdd && (
          <button
            type="button"
            className={styles.chip}
            data-push
            aria-label="Add an agent"
            title="Also send the task to another agent, each in a workspace and branch of its own"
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
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </form>
  );

  return form;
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

function plan(recipe: RecipeStatus): string {
  if (recipe.kind !== 'approved') return '';
  const { setup, run } = recipe.recipe;
  if (setup && run) return 'Runs setup, then starts the service.';
  if (setup) return 'Runs setup.';
  if (run) return 'Starts the service.';
  return '';
}
