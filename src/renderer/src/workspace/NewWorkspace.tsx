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
import { Bot } from 'lucide-react';
import { platform } from '../platform';
import { Button } from '../ui/Button';
import { Select, type SelectOption } from '../ui/Select';
import { LaunchSelects, type LaunchChange } from './LaunchChoices';
import { AgentLogo } from '../ui/AgentLogo';
import { DestinationPicker } from './Destination';
import type { Destination } from './destination';
import styles from './NewWorkspace.module.css';

export interface Task {
  readonly agent: AgentId;
  readonly prompt: string;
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
  readonly onCreated: (workspace: WorkspaceInfo, waited: boolean, task: Task | undefined) => void;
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
  const chosenName = agent ? ownName.trim() : text.trim();
  const named = chosenName !== '';
  const name = agent ? chosenName || taskName(prompt) : chosenName;
  const madeUp = workspaceSlug(name);
  const ownBranch = destination.kind === 'new' ? destination.branch : undefined;
  const ready = name !== '' && (madeUp !== '' || destination.kind === 'existing' || ownBranch);
  const chosenAgent = agents.find((option) => option.id === agent);

  const background = agent !== null && onBackground !== undefined ? onBackground : undefined;

  const start = async (leave?: () => void) => {
    if (!ready || pending) return;
    setPending(true);
    setError(undefined);
    const task = agent && prompt ? { agent, prompt } : undefined;
    const creating = window.disnodo.workspaces.create(project.id, {
      name,
      // A name made from the prompt may repeat, and a better title may replace it.
      named,
      branch:
        destination.kind === 'existing'
          ? { kind: 'existing', name: destination.branch }
          : { kind: 'new', name: ownBranch, from: destination.from },
    });
    leave?.();
    const result = await creating;
    setPending(false);
    if (result.ok) {
      drafts.delete(project.id);
      onCreated(result.value, mounted.current, task);
    } else if (mounted.current) setError(result.error);
    else onAbandonedFailure(name, result.error);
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
              }}
            />
          )}
          {chosenInfo && (
            <LaunchSelects
              agent={chosenInfo}
              choices={launch[chosenInfo.id]}
              variant="chip"
              onChange={onLaunchChange}
              returnFocus={nameField}
            />
          )}
          <Button
            type="submit"
            variant="primary"
            className={styles.submit}
            shortcut="Enter"
            title={background ? `Start (Enter) · ${backgroundShortcut} keeps you here` : undefined}
            disabled={!ready || pending}
          >
            {agent ? 'Start task' : 'Create workspace'}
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
          madeUp={madeUp}
          base={project.base || 'HEAD'}
          branches={branches}
          workspaces={workspaces}
          disabled={pending}
          onOpen={() => void readBranches(project.id)}
          onGoTo={onGoTo}
          prompt={nameField}
        />
      </div>
      {plan(project.recipe) && <p className={styles.facts}>{plan(project.recipe)}</p>}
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
