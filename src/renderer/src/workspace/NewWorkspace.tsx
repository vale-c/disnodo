import { useEffect, useEffectEvent, useRef, useState } from 'react';
import {
  workspaceNameLimit,
  workspaceSlug,
  type BranchInfo,
  type ProjectId,
  type ProjectInfo,
  type WorkspaceId,
  type WorkspaceInfo,
} from '@shared/workspace';
import { isAgentId, type AgentId, type AgentInfo, type LaunchChoices } from '@shared/agents';
import { Bot, Folder } from 'lucide-react';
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
  readonly projects: readonly ProjectInfo[];
  readonly onProjectChange: (id: ProjectId) => void;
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

interface Draft {
  readonly prompt: string;
  readonly manualName: string;
}

/** Unsent text per project, kept while the developer looks at other work. */
const drafts = new Map<ProjectId, Draft>();

export function NewWorkspace({
  project,
  projects,
  onProjectChange,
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
  const [draft, setDraft] = useState(
    () => drafts.get(project.id) ?? { prompt: '', manualName: '' },
  );
  const saveDraft = (next: Draft) => {
    drafts.set(project.id, next);
    setDraft(next);
    setError(undefined);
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

  const prompt = agent ? draft.prompt.trim() : '';
  const chosenName = (agent ? ownName : draft.manualName).trim();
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
      if (drafts.get(project.id) === draft) {
        const remaining = agent ? { ...draft, prompt: '' } : { ...draft, manualName: '' };
        if (remaining.prompt || remaining.manualName) drafts.set(project.id, remaining);
        else drafts.delete(project.id);
      }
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
    mark: <AgentLogo agent={option.id} />,
  }));
  const projectOptions: SelectOption<ProjectId>[] = projects.map((option) => ({
    value: option.id,
    label: projects.some((other) => other.id !== option.id && other.name === option.name)
      ? option.displayRoot
      : option.name,
    short: option.name,
  }));

  return (
    <form
      className={styles.view}
      aria-label="New task"
      onSubmit={(event) => {
        event.preventDefault();
        void start();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented && onCancel) {
          event.preventDefault();
          onCancel();
        }
      }}
    >
      <header className={styles.context}>
        <h1 className={styles.title}>New task</h1>
        {projects.length > 1 ? (
          <Select
            label="Project"
            variant="chip"
            icon={<Folder aria-hidden />}
            value={project.id}
            options={projectOptions}
            onChange={onProjectChange}
            returnFocus={nameField}
          />
        ) : (
          <span className={styles.project} title={project.displayRoot}>
            {project.name}
          </span>
        )}
      </header>
      <div className={styles.composer}>
        <textarea
          ref={nameField}
          className={styles.input}
          aria-label={agent ? 'Prompt' : 'Task name'}
          placeholder={agent ? 'Describe the task' : 'Task name'}
          value={agent ? draft.prompt : draft.manualName}
          rows={agent ? 3 : 1}
          maxLength={agent ? 32_000 : workspaceNameLimit}
          spellCheck={agent !== null}
          autoComplete="off"
          autoFocus
          onChange={(event) => {
            const value = event.target.value;
            saveDraft(
              agent
                ? { ...draft, prompt: value }
                : { ...draft, manualName: value.replace(/\s*\n\s*/g, ' ') },
            );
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
              options={[
                ...agentOptions,
                { value: 'none', label: 'Choose an agent later', short: 'Choose later' },
              ]}
              returnFocus={nameField}
              onChange={(id) => {
                setAgent(isAgentId(id) ? id : null);
              }}
            />
          )}
          {chosenAgent && (
            <LaunchSelects
              agent={chosenAgent}
              choices={launch[chosenAgent.id]}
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
            {pending ? (agent ? 'Starting…' : 'Creating…') : agent ? 'Start task' : 'Create task'}
          </Button>
        </div>
      </div>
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
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </form>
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
