import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import {
  workspaceNameLimit,
  workspaceSlug,
  type BranchInfo,
  type ProjectId,
  type ProjectInfo,
  type WorkspaceId,
  type WorkspaceInfo,
} from '@shared/workspace';
import { themeInstructions, themeRequestTitle } from '@shared/theme-prompt';
import type { AttachmentId } from '@shared/attachments';
import { isAgentId, type AgentId, type AgentInfo, type LaunchChoices } from '@shared/agents';
import { Bot, Folder } from 'lucide-react';
import { platform } from '../platform';
import { Button } from '../ui/Button';
import { Select, type SelectOption } from '../ui/Select';
import { LaunchSelects, type LaunchChange } from './LaunchChoices';
import { AgentLogo } from '../ui/AgentLogo';
import { AttachmentButton, AttachmentList, useDraftAttachments } from './DraftAttachments';
import { DestinationPicker } from './Destination';
import { usePalette } from '../theme';
import type { Destination } from './destination';
import { Ambient } from './Ambient';
import styles from './NewWorkspace.module.css';

export interface Task {
  readonly agent: AgentId;
  readonly prompt: string | undefined;
  readonly attachmentIds: AttachmentId[] | undefined;
}

interface NewWorkspaceProps {
  readonly project: ProjectInfo | undefined;
  readonly themeRequest?: true | undefined;
  readonly projects: readonly ProjectInfo[];
  readonly onProjectChange: (id: ProjectId | null) => void;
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
  ) => Promise<boolean>;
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
const drafts = new Map<ProjectId | 'theme' | null, Draft>();

export function NewWorkspace({
  project,
  themeRequest,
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
  const projectId = project?.id ?? null;
  const draftKey = themeRequest ? 'theme' : projectId;
  const [draft, setDraft] = useState(
    () =>
      drafts.get(draftKey) ?? {
        prompt: themeRequest ? `${themeRequestTitle}\n\n` : '',
        manualName: '',
      },
  );
  const saveDraft = (next: Draft) => {
    drafts.set(draftKey, next);
    setDraft(next);
    setError(undefined);
  };
  const attachments = useDraftAttachments(projectId, draftKey);
  const [picked, setAgent] = useState<AgentId | null>();
  const agent = picked === undefined ? (defaultAgent ?? null) : picked;
  const promptLimit = 32_000 - (themeRequest ? themeInstructions.length + 2 : 0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [ownName, setOwnName] = useState('');
  const [destination, setDestination] = useState<Destination>({ kind: 'new' });
  const [branches, setBranches] = useState<readonly BranchInfo[] | 'reading'>('reading');
  const nameField = useRef<HTMLTextAreaElement>(null);
  const form = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => {
    const field = nameField.current;
    if (themeRequest && field) field.setSelectionRange(field.value.length, field.value.length);
  }, [themeRequest]);
  const { appearance } = usePalette();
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
    if (projectId !== null) void readBranches(projectId);
  }, [projectId]);

  const prompt = agent ? draft.prompt.trim() : '';
  const chosenName = (agent ? ownName : draft.manualName).trim();
  const named = chosenName !== '';
  const firstAttachment = attachments.items[0];
  const attachmentName = firstAttachment
    ? taskName(firstAttachment.name) || 'Review attachments'
    : '';
  const name = agent ? chosenName || taskName(prompt) || attachmentName : chosenName;
  const madeUp = workspaceSlug(name);
  const ownBranch = destination.kind === 'new' ? destination.branch : undefined;
  const ready =
    (!themeRequest || agent !== null) &&
    name !== '' &&
    (projectId === null || madeUp !== '' || destination.kind === 'existing' || ownBranch);
  const chosenAgent = agents.find((option) => option.id === agent);

  const background = agent !== null && onBackground !== undefined ? onBackground : undefined;

  const start = async (leave?: () => void) => {
    if (!ready || pending) return;
    const ids = agent ? attachments.claim() : [];
    if (!ids) return;
    setPending(true);
    setError(undefined);
    try {
      if (ids.length > 0) {
        const checked = await window.disnodo.attachments.check(projectId, ids);
        if (!checked.ok) {
          attachments.finish(false);
          if (mounted.current) setError(checked.error);
          else onAbandonedFailure(name, checked.error);
          return;
        }
      }
      const taskPrompt = themeRequest ? `${prompt}\n\n${themeInstructions}` : prompt;
      const task =
        agent && (prompt || ids.length > 0)
          ? { agent, prompt: taskPrompt || undefined, attachmentIds: ids.length ? ids : undefined }
          : undefined;
      const creating = window.disnodo.workspaces.create(projectId, {
        name,
        named,
        branch:
          projectId === null
            ? undefined
            : destination.kind === 'existing'
              ? { kind: 'existing', name: destination.branch }
              : { kind: 'new', name: ownBranch, from: destination.from },
      });
      if (mounted.current) leave?.();
      const result = await creating;
      if (result.ok) {
        const launched = onCreated(result.value, mounted.current, task);
        const sent = ids.length === 0 || (await launched);
        if (ids.length > 0) attachments.finish(sent);
        if (sent && drafts.get(draftKey) === draft) {
          const remaining = agent ? { ...draft, prompt: '' } : { ...draft, manualName: '' };
          if (remaining.prompt || remaining.manualName) drafts.set(draftKey, remaining);
          else drafts.delete(draftKey);
        }
      } else {
        if (ids.length > 0) attachments.finish(false);
        if (mounted.current) setError(result.error);
        else onAbandonedFailure(name, result.error);
      }
    } catch (error) {
      if (ids.length > 0) attachments.finish(false);
      const message = error instanceof Error ? error.message : String(error);
      if (mounted.current) setError(message);
      else onAbandonedFailure(name, message);
    } finally {
      if (mounted.current) setPending(false);
    }
  };

  const attach = async (choose: () => Promise<string | undefined>, refocus = false) => {
    const error = await choose();
    if (!mounted.current) return;
    setError(error);
    if (refocus) nameField.current?.focus();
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
  const projectOptions: SelectOption<ProjectId | 'none'>[] = [
    { value: 'none', label: 'No project' },
    ...projects.map((option) => ({
      value: option.id,
      label: projects.some((other) => other.id !== option.id && other.name === option.name)
        ? option.displayRoot
        : option.name,
      short: option.name,
    })),
  ];

  return (
    <>
      {appearance.taskArtwork !== 'off' && <Ambient scene={appearance.taskArtwork} around={form} />}
      <form
        ref={form}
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
          <h1 className={styles.title}>{themeRequest ? 'Design a theme' : 'New task'}</h1>
          {!themeRequest && projects.length > 0 ? (
            <Select
              label="Project"
              variant="chip"
              icon={<Folder aria-hidden />}
              value={projectId ?? 'none'}
              options={projectOptions}
              onChange={(id) => {
                onProjectChange(id === 'none' ? null : id);
              }}
              disabled={pending}
              returnFocus={nameField}
            />
          ) : (
            <span className={styles.project}>No project</span>
          )}
        </header>
        {themeRequest && (
          <p id="theme-task-hint" className={styles.hint}>
            Add the colours or mood you want. Disnodo tells the agent how to save a theme you can
            import from Appearance.
          </p>
        )}
        <div
          className={styles.composer}
          onPaste={(event) => {
            if (!agent || !event.nativeEvent.isTrusted || !event.clipboardData.files.length) return;
            event.preventDefault();
            if (!pending) void attach(attachments.transfer);
          }}
          onDragOver={(event) => {
            if (agent && event.dataTransfer.types.includes('Files')) event.preventDefault();
          }}
          onDrop={(event) => {
            if (!agent || !event.nativeEvent.isTrusted || !event.dataTransfer.files.length) return;
            event.preventDefault();
            if (!pending) void attach(attachments.transfer, true);
          }}
        >
          <textarea
            ref={nameField}
            className={styles.input}
            aria-label={agent ? 'Prompt' : 'Task name'}
            aria-describedby={themeRequest ? 'theme-task-hint' : undefined}
            placeholder={agent ? 'Describe the task' : 'Task name'}
            value={agent ? draft.prompt : draft.manualName}
            rows={agent ? 3 : 1}
            maxLength={agent ? promptLimit : workspaceNameLimit}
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
          {agent && (
            <AttachmentList
              draft={attachments}
              onRemove={(id) => {
                void attachments.remove(id);
                setError(undefined);
                nameField.current?.focus();
              }}
            />
          )}
          <div className={styles.bar}>
            {agent && (
              <AttachmentButton
                draft={attachments}
                disabled={pending}
                onPick={() => void attach(attachments.pick, true)}
              />
            )}
            {agents.length > 0 && (
              <Select<AgentId | 'none'>
                label="Agent"
                variant="chip"
                icon={<Bot aria-hidden />}
                value={agent ?? 'none'}
                options={[
                  ...agentOptions,
                  ...(!themeRequest
                    ? [
                        {
                          value: 'none' as const,
                          label: 'Choose an agent later',
                          short: 'Choose later',
                        },
                      ]
                    : []),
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
              title={
                background ? `Start (Enter) · ${backgroundShortcut} keeps you here` : undefined
              }
              disabled={!ready || pending || (agent !== null && attachments.busy)}
            >
              {pending ? (agent ? 'Starting…' : 'Creating…') : agent ? 'Start task' : 'Create task'}
            </Button>
          </div>
        </div>
        {project && (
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
        )}
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
      </form>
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
