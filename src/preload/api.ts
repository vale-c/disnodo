import type {
  CommandResult,
  CreateTerminalRequest,
  DesktopNotification,
  NotificationTarget,
  StartOutcome,
} from '../shared/ipc';
import type { EditorChoice, EditorId } from '../shared/editor';
import type { CommandId, Platform } from '../shared/keymap';
import type { PreviewBounds, PreviewState, Viewport } from '../shared/preview';
import type { NotifySettings, Settings, Theme } from '../shared/settings';
import type { Appearance } from '../shared/themes';
import type {
  AgentDelivery,
  TerminalEvent,
  TerminalSessionId,
  TerminalServer,
  TerminalSessionInfo,
  TerminalSize,
} from '../shared/terminal';
import type {
  BranchInfo,
  ChangeSummary,
  OutputSlice,
  ProjectId,
  ProjectInfo,
  RecipeDraft,
  Removal,
  PullRequestFailures,
  PullRequestReview,
  ShipState,
  PullRequestInfo,
  WorkspaceChanges,
  WorkspaceCommits,
  WorkspaceFiles,
  FileContent,
  FileSave,
  WorkspaceId,
  WorkspaceInfo,
} from '../shared/workspace';
import type { AgentId, AgentInfo, ProviderReport } from '../shared/agents';

export interface TerminalApi {
  create(request: CreateTerminalRequest): Promise<CommandResult<TerminalSessionInfo>>;
  list(): Promise<TerminalSessionInfo[]>;
  servers(workspaceId: WorkspaceId): Promise<TerminalServer[]>;
  /** The first event is a `reset`. */
  attach(id: TerminalSessionId): Promise<void>;
  detach(id: TerminalSessionId): Promise<void>;
  input(id: TerminalSessionId, data: string): void;
  /** The only way the renderer types text of its own into an agent: main checks it is there. */
  sendToAgent(id: TerminalSessionId, text: string): Promise<AgentDelivery>;
  /** Sent only if the agent waits for a prompt and has reported since turn `after`. */
  followUp(
    id: TerminalSessionId,
    text: string,
    after: number | null,
  ): Promise<CommandResult<number>>;
  /** One character per byte, e.g. legacy mouse reports. */
  inputBinary(id: TerminalSessionId, data: string): void;
  resize(id: TerminalSessionId, size: TerminalSize): void;
  /** Output the terminal has finished parsing. */
  ack(id: TerminalSessionId, chars: number): void;
  kill(id: TerminalSessionId): Promise<void>;
  /** False when the user chose to keep a running job. */
  close(id: TerminalSessionId): Promise<boolean>;
  /** '' returns to the program's own titles. */
  rename(id: TerminalSessionId, name: string): Promise<void>;
  onEvent(listener: (event: TerminalEvent) => void): () => void;
  onChanged(listener: () => void): () => void;
}

export interface WorkspaceApi {
  projects(): Promise<ProjectInfo[]>;
  /** null when the user cancelled. */
  addProject(): Promise<CommandResult<ProjectInfo | null>>;
  cloneProject(source: string): Promise<CommandResult<ProjectInfo | null>>;
  createProject(name: string): Promise<CommandResult<ProjectInfo | null>>;
  /** The workspace folders left on disk, or null when the user chose to keep a running job. */
  forgetProject(id: ProjectId): Promise<CommandResult<string[] | null>>;
  /** Refused unless the file is still at `revision`. */
  saveRecipe(
    projectId: ProjectId,
    recipe: RecipeDraft,
    revision: string | null,
  ): Promise<CommandResult>;
  approveRecipe(projectId: ProjectId, fingerprint: string): Promise<CommandResult>;
  list(): Promise<WorkspaceInfo[]>;
  /** Without `branch` a new one is made; `numbered` takes the first free of `name`, `name 2`… */
  create(
    projectId: ProjectId,
    name: string,
    branch?: string,
    numbered?: boolean,
  ): Promise<CommandResult<WorkspaceInfo>>;
  branches(id: ProjectId): Promise<CommandResult<BranchInfo[]>>;
  start(id: WorkspaceId): Promise<CommandResult<StartOutcome>>;
  stop(id: WorkspaceId): Promise<CommandResult>;
  setup(id: WorkspaceId): Promise<CommandResult<StartOutcome>>;
  /** False when the user chose to keep a running job. */
  archive(id: WorkspaceId): Promise<CommandResult<boolean>>;
  restore(id: WorkspaceId): Promise<CommandResult>;
  forget(id: WorkspaceId): Promise<CommandResult>;
  removal(id: WorkspaceId): Promise<CommandResult<Removal>>;
  changes(id: WorkspaceId): Promise<CommandResult<WorkspaceChanges>>;
  commits(id: WorkspaceId): Promise<CommandResult<WorkspaceCommits>>;
  shipState(id: WorkspaceId): Promise<CommandResult<ShipState>>;
  /** Commits everything, pushes, and opens a pull request if there is none. */
  ship(id: WorkspaceId, message: string | null): Promise<CommandResult<ShipState>>;
  pullRequestFailures(id: WorkspaceId): Promise<CommandResult<PullRequestFailures>>;
  pullRequestReview(id: WorkspaceId): Promise<CommandResult<PullRequestReview>>;
  files(id: WorkspaceId): Promise<CommandResult<WorkspaceFiles>>;
  readFile(id: WorkspaceId, path: string): Promise<CommandResult<FileContent>>;
  /** Refused if the file changed on disk since `version` was read. */
  writeFile(
    id: WorkspaceId,
    path: string,
    text: string,
    version: string,
  ): Promise<CommandResult<FileSave>>;
  /** So quitting asks before losing them. */
  reportUnsaved(paths: readonly string[]): void;
  /** Puts the file back as it is on the base branch. */
  discardFile(id: WorkspaceId, path: string): Promise<CommandResult>;
  changeSummaries(): Promise<Partial<Record<WorkspaceId, ChangeSummary>>>;
  pullRequests(): Promise<Partial<Record<WorkspaceId, PullRequestInfo>>>;
  /** The branch stays. `discard` fingerprints the changes the user agreed to lose. */
  delete(id: WorkspaceId, discard: string | null): Promise<CommandResult>;
  /** The branch and folder keep their names. */
  rename(id: WorkspaceId, name: string): Promise<CommandResult>;
  /** One place among its project's active workspaces. */
  move(id: WorkspaceId, towards: 'start' | 'end'): Promise<CommandResult>;
  reveal(id: WorkspaceId): Promise<CommandResult>;
  openPage(id: WorkspaceId): Promise<CommandResult>;
  /** The editor becomes the choice. */
  openInEditor(id: WorkspaceId, editor: EditorId): Promise<CommandResult>;
  output(id: WorkspaceId, since: number): Promise<OutputSlice>;
  agents(): Promise<AgentInfo[]>;
  /** `again` reads the login shell's PATH afresh, for an agent installed since. */
  diagnoseAgents(again?: boolean): Promise<ProviderReport>;
  editors(): Promise<EditorChoice>;
  chooseEditor(editor: EditorId): Promise<CommandResult>;
  onChanged(listener: () => void): () => void;
  onOutput(listener: (id: WorkspaceId) => void): () => void;
}

export interface PreviewApi {
  state(): Promise<PreviewState | null>;
  show(workspaceId: WorkspaceId | null): void;
  /** null hides the native preview. */
  setBounds(bounds: PreviewBounds | null): void;
  /** A data URL of the visible page. */
  capture(): Promise<string | null>;
  reload(): Promise<void>;
  /** Holds for the shown workspace until another is entered. */
  open(url: string): Promise<CommandResult>;
  back(): Promise<void>;
  forward(): Promise<void>;
  toggleDevTools(): Promise<void>;
  clearErrors(): Promise<void>;
  /** Fails while the page's developer tools are open. */
  inspect(on: boolean): Promise<CommandResult>;
  /** The message for the agent; its screenshot is saved in the workspace's checkout. */
  inspectPrompt(request: {
    readonly note: string;
    readonly viewport: Viewport;
  }): Promise<CommandResult<string>>;
  onChanged(listener: () => void): () => void;
}

export interface SettingsApi {
  get(): Promise<Settings>;
  /** Answers with every setting as it now is. */
  set(change: SettingsChange): Promise<CommandResult<Settings>>;
}

export interface SettingsChange {
  readonly theme?: Theme;
  readonly agent?: AgentId;
  readonly agentArgs?: { readonly id: AgentId; readonly text: string };
  /** A model or effort of null returns to the agent's own default. */
  readonly agentLaunch?: {
    readonly id: AgentId;
    readonly model?: string | null;
    readonly effort?: string | null;
    readonly fast?: boolean;
    readonly access?: 'full' | 'ask';
  };
  readonly appearance?: Partial<Appearance>;
  readonly notify?: Partial<NotifySettings>;
  /** New sessions keep running after Disnodo quits. */
  readonly persistentSessions?: boolean;
}

/** `window.disnodo`. */
export interface DisnodoApi {
  readonly platform: Platform;
  readonly terminal: TerminalApi;
  readonly preview: PreviewApi;
  readonly workspaces: WorkspaceApi;
  readonly settings: SettingsApi;
  toggleDevTools(): Promise<void>;
  /** Including the sessions that would keep running. */
  quitAndStopAll(): Promise<void>;
  /** In the default browser; anything but http and https is refused in words for the user. */
  openLink(address: string): Promise<CommandResult>;
  /** Shortcuts pressed while a native view had focus. */
  onCommand(listener: (command: CommandId) => void): () => void;
  /** Dropped while the window has focus. */
  notify(notification: DesktopNotification): void;
  onNotificationClicked(listener: (target: NotificationTarget) => void): () => void;
}
