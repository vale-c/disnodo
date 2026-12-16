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
import type { AttachmentId } from '@shared/attachments';
import type { AccountId } from '@shared/accounts';
import { isAgentId, type AgentId, type AgentInfo, type LaunchChoices } from '@shared/agents';
import { Bot } from 'lucide-react';
import { AccountChip } from '../accounts/AccountChip';
import { accountsOf, useAccounts } from '../accounts/useAccounts';
import { platform } from '../platform';
import { Button } from '../ui/Button';
import { Select, type SelectOption } from '../ui/Select';
import { LaunchSelects, type LaunchChange } from './LaunchChoices';
import { AgentLogo } from '../ui/AgentLogo';
import { AttachmentButton, AttachmentList, useDraftAttachments } from './DraftAttachments';
import { DestinationPicker } from './Destination';
import { usePalette } from '../theme';
import type { Destination } from './destination-picker-model';
import type { TaskPrefill } from './selection';
import { attachmentTaskName, taskName } from './task-title';
import { TaskProjectPicker } from './TaskProjectPicker';
import { Ambient } from './Ambient';
import styles from './NewWorkspace.module.css';

export interface Task {
  readonly agent: AgentId;
  /** As it was when the developer pressed Start. */
  readonly account: AccountId | undefined;
  readonly prompt: string | undefined;
  readonly attachmentIds: AttachmentId[] | undefined;
  readonly attachmentDraftId?: string | undefined;
}

interface NewWorkspaceProps {
  readonly project: ProjectInfo | undefined;
  readonly prefill: TaskPrefill | undefined;
  readonly projects: readonly ProjectInfo[];
  readonly onProjectChange: (id: ProjectId | null) => void;
  /** The project's own. */
  readonly workspaces: readonly WorkspaceInfo[];
  readonly onGoTo: (id: WorkspaceId) => void;
  readonly agents: readonly AgentInfo[];
  readonly defaultAgent: AgentId | undefined;
  readonly launch: Readonly<Partial<Record<AgentId, LaunchChoices>>>;
  readonly onLaunchChange: (change: LaunchChange) => void;
  readonly onManageAccounts: (agent: AgentId) => void;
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
const drafts = new Map<ProjectId | null, Draft>();

export function NewWorkspace({ prefill, ...props }: NewWorkspaceProps) {
  const projectId = props.project?.id ?? null;
  const [draft, setDraft] = useState(
    () =>
      (prefill ? undefined : drafts.get(projectId)) ?? {
        prompt: prefill?.prompt ?? '',
        manualName: '',
      },
  );
  const attachments = useDraftAttachments(projectId, prefill?.id);
  return (
    <WorkspaceForm
      key={projectId ?? 'none'}
      {...props}
      draft={draft}
      attachments={attachments}
      onDraftChange={(next) => {
        if (!prefill) drafts.set(projectId, next);
        setDraft(next);
      }}
      onSent={(agent) => {
        if (prefill || drafts.get(projectId) !== draft) return;
        const remaining = agent ? { ...draft, prompt: '' } : { ...draft, manualName: '' };
        if (remaining.prompt || remaining.manualName) drafts.set(projectId, remaining);
        else drafts.delete(projectId);
      }}
    />
  );
}

interface WorkspaceFormProps extends Omit<NewWorkspaceProps, 'prefill'> {
  readonly draft: Draft;
  readonly attachments: ReturnType<typeof useDraftAttachments>;
  readonly onDraftChange: (draft: Draft) => void;
  readonly onSent: (agent: AgentId | null) => void;
}

function WorkspaceForm({
  project,
  draft,
  attachments,
  onDraftChange,
  onSent,
  projects,
  onProjectChange,
  workspaces,
  onGoTo,
  agents,
  defaultAgent,
  launch,
  onLaunchChange,
  onManageAccounts,
  onCreated,
  onAbandonedFailure,
  onCancel,
  onBackground,
  backgroundRequest,
}: WorkspaceFormProps) {
  const projectId = project?.id ?? null;
  const [picked, setAgent] = useState<AgentId | null>();
  const agent = picked === undefined ? (defaultAgent ?? null) : picked;
  const accounts = accountsOf(useAccounts(), agent);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [ownName, setOwnName] = useState('');
  const [destination, setDestination] = useState<Destination>({ kind: 'new' });
  const [branches, setBranches] = useState<readonly BranchInfo[] | 'reading'>('reading');
  const nameField = useRef<HTMLTextAreaElement>(null);
  const form = useRef<HTMLFormElement>(null);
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
  const attachmentName = attachmentTaskName(attachments.items[0]?.name);
  const name = agent ? chosenName || taskName(prompt) || attachmentName : chosenName;
  const madeUp = workspaceSlug(name);
  const ownBranch = destination.kind === 'new' ? destination.branch : undefined;
  const ready =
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
        const checked = await attachments.check(ids);
        if (!checked.ok) {
          attachments.finish(false);
          if (mounted.current) setError(checked.error);
          else onAbandonedFailure(name, checked.error);
          return;
        }
      }
      const task =
        agent && (prompt || ids.length > 0)
          ? {
              agent,
              account: accounts?.active,
              prompt: prompt || undefined,
              attachmentIds: ids.length ? ids : undefined,
              attachmentDraftId: attachments.draftId,
            }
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
        const sent = await onCreated(result.value, mounted.current, task);
        if (ids.length > 0) attachments.finish(sent);
        if (sent) onSent(agent);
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
          <h1 className={styles.title}>New task</h1>
          <TaskProjectPicker
            projects={projects}
            projectId={projectId}
            onChange={onProjectChange}
            disabled={pending || attachments.busy}
            prompt={nameField}
          />
        </header>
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
            placeholder={agent ? 'Describe the task' : 'Task name'}
            value={agent ? draft.prompt : draft.manualName}
            rows={agent ? 3 : 1}
            maxLength={agent ? 32_000 : workspaceNameLimit}
            spellCheck={agent !== null}
            autoComplete="off"
            autoFocus
            onChange={(event) => {
              const value = event.target.value;
              setError(undefined);
              onDraftChange(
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
                  { value: 'none', label: 'Choose an agent later', short: 'Choose later' },
                ]}
                returnFocus={nameField}
                onChange={(id) => {
                  setAgent(isAgentId(id) ? id : null);
                }}
              />
            )}
            {chosenAgent && (
              <>
                <AccountChip
                  accounts={accounts}
                  onManage={onManageAccounts}
                  onFailed={setError}
                  returnFocus={nameField}
                />
                <LaunchSelects
                  agent={chosenAgent}
                  choices={launch[chosenAgent.id]}
                  variant="chip"
                  onChange={onLaunchChange}
                  returnFocus={nameField}
                />
              </>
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
