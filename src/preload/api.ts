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
  /** The local servers that the workspace's running terminals, and the jobs they started, serve. */
  servers(workspaceId: WorkspaceId): Promise<TerminalServer[]>;
  /** Starts the session's event stream; the first event is a `reset`. */
  attach(id: TerminalSessionId): Promise<void>;
  detach(id: TerminalSessionId): Promise<void>;
  input(id: TerminalSessionId, data: string): void;
  /**
   * Types text into the session's agent and submits it, unless main finds the agent ended or
   * waiting on the developer. The only way the renderer sends an agent text of its own.
   */
  sendToAgent(id: TerminalSessionId, text: string): Promise<AgentDelivery>;
  /**
   * Submits a queued follow-up if the session's agent waits for a prompt and has reported since
   * the turn `after`; the turn it went at, or why it was held.
   */
  followUp(
    id: TerminalSessionId,
    text: string,
    after: number | null,
  ): Promise<CommandResult<number>>;
  /** Raw bytes as one character each, e.g. legacy mouse reports xterm emits as binary. */
  inputBinary(id: TerminalSessionId, data: string): void;
  resize(id: TerminalSessionId, size: TerminalSize): void;
  /** Acknowledges output the terminal has finished parsing. */
  ack(id: TerminalSessionId, chars: number): void;
  kill(id: TerminalSessionId): Promise<void>;
  /** Closes the session; false when the user chose to keep a running job. */
  close(id: TerminalSessionId): Promise<boolean>;
  /** Gives a live session a name that holds over its program's titles; '' returns the program's. */
  rename(id: TerminalSessionId, name: string): Promise<void>;
  onEvent(listener: (event: TerminalEvent) => void): () => void;
  /** The session list changed; query it again. */
  onChanged(listener: () => void): () => void;
}

export interface WorkspaceApi {
  projects(): Promise<ProjectInfo[]>;
  /** Asks for a folder and adds its repository; null when the user cancelled. */
  addProject(): Promise<CommandResult<ProjectInfo | null>>;
  /** Asks where, clones `source` there and adds it; null when the choice was cancelled. */
  cloneProject(source: string): Promise<CommandResult<ProjectInfo | null>>;
  /** Asks where, starts a new repository named `name` there and adds it. */
  createProject(name: string): Promise<CommandResult<ProjectInfo | null>>;
  /**
   * Forgets a project with no workspaces, or whose folder is gone. Resolves to the workspace
   * folders that stay on disk, or null when the user chose to keep a running job.
   */
  forgetProject(id: ProjectId): Promise<CommandResult<string[] | null>>;
  /** Writes the recipe if its file is still at `revision`, and approves it. */
  saveRecipe(
    projectId: ProjectId,
    recipe: RecipeDraft,
    revision: string | null,
  ): Promise<CommandResult>;
  /** Approves the recipe on disk if it still has `fingerprint`. */
  approveRecipe(projectId: ProjectId, fingerprint: string): Promise<CommandResult>;
  list(): Promise<WorkspaceInfo[]>;
  /**
   * With `branch`, the workspace takes that local branch as it is. Without, a new one is made, and
   * `numbered` takes the first free of `name`, `name 2`… for a name the developer did not type.
   */
  create(
    projectId: ProjectId,
    name: string,
    branch?: string,
    numbered?: boolean,
  ): Promise<CommandResult<WorkspaceInfo>>;
  /** The project's local branches, the one committed to last first. */
  branches(id: ProjectId): Promise<CommandResult<BranchInfo[]>>;
  start(id: WorkspaceId): Promise<CommandResult<StartOutcome>>;
  stop(id: WorkspaceId): Promise<CommandResult>;
  setup(id: WorkspaceId): Promise<CommandResult<StartOutcome>>;
  /** False when the user chose to keep a running job. */
  archive(id: WorkspaceId): Promise<CommandResult<boolean>>;
  restore(id: WorkspaceId): Promise<CommandResult>;
  forget(id: WorkspaceId): Promise<CommandResult>;
  removal(id: WorkspaceId): Promise<CommandResult<Removal>>;
  /** The workspace's work against its project's base branch: commits and uncommitted changes. */
  changes(id: WorkspaceId): Promise<CommandResult<WorkspaceChanges>>;
  /** The commits the branch has made since it left its project's base branch. */
  commits(id: WorkspaceId): Promise<CommandResult<WorkspaceCommits>>;
  /** Where the branch stands: uncommitted work, unpushed commits, its pull request. */
  shipState(id: WorkspaceId): Promise<CommandResult<ShipState>>;
  /** Commits everything with `message`, pushes, and opens a pull request if there is none. */
  ship(id: WorkspaceId, message: string | null): Promise<CommandResult<ShipState>>;
  /** The failed checks of the branch's pull request, each with the end of its job's log. */
  pullRequestFailures(id: WorkspaceId): Promise<CommandResult<PullRequestFailures>>;
  /** Unresolved review threads and change requests on the branch's pull request. */
  pullRequestReview(id: WorkspaceId): Promise<CommandResult<PullRequestReview>>;
  /** The checkout's files, Git's ignored ones aside. */
  files(id: WorkspaceId): Promise<CommandResult<WorkspaceFiles>>;
  /** One file of the checkout, read to be shown; nothing outside it can be read. */
  readFile(id: WorkspaceId, path: string): Promise<CommandResult<FileContent>>;
  /** Saves a file of the checkout, refused if it changed on disk since `version` was read. */
  writeFile(
    id: WorkspaceId,
    path: string,
    text: string,
    version: string,
  ): Promise<CommandResult<FileSave>>;
  /** Names the files with unsaved edits, so quitting asks before losing them. */
  reportUnsaved(paths: readonly string[]): void;
  /** Puts one changed file back as it is on the base branch; its changes are lost. */
  discardFile(id: WorkspaceId, path: string): Promise<CommandResult>;
  changeSummaries(): Promise<Partial<Record<WorkspaceId, ChangeSummary>>>;
  /** The newest pull request of each active workspace's branch, where GitHub is reachable. */
  pullRequests(): Promise<Partial<Record<WorkspaceId, PullRequestInfo>>>;
  /**
   * Deletes the worktree folder and forgets the workspace; the branch stays. `discard` is the
   * fingerprint of the changes the user saw and agreed to lose, or null to refuse any.
   */
  delete(id: WorkspaceId, discard: string | null): Promise<CommandResult>;
  /** Changes the workspace's label; its branch and folder keep theirs. */
  rename(id: WorkspaceId, name: string): Promise<CommandResult>;
  /** Moves the workspace one place among its project's active workspaces. */
  move(id: WorkspaceId, towards: 'start' | 'end'): Promise<CommandResult>;
  reveal(id: WorkspaceId): Promise<CommandResult>;
  /** Opens the page the workspace's running service serves, in the default browser. */
  openPage(id: WorkspaceId): Promise<CommandResult>;
  /** Opens the workspace's folder in the editor, and remembers the editor as the choice. */
  openInEditor(id: WorkspaceId, editor: EditorId): Promise<CommandResult>;
  output(id: WorkspaceId, since: number): Promise<OutputSlice>;
  agents(): Promise<AgentInfo[]>;
  /** Every known agent, installed or not, with its version and what Disnodo supports for it. */
  /** `again` reads the login shell's PATH afresh, for an agent installed since. */
  diagnoseAgents(again?: boolean): Promise<ProviderReport>;
  /** The editors found on the login shell's PATH, and the one chosen among them. */
  editors(): Promise<EditorChoice>;
  chooseEditor(editor: EditorId): Promise<CommandResult>;
  /** Projects or workspaces changed; query them again. */
  onChanged(listener: () => void): () => void;
  onOutput(listener: (id: WorkspaceId) => void): () => void;
}

export interface PreviewApi {
  state(): Promise<PreviewState | null>;
  /** Shows this workspace's page, or none. */
  show(workspaceId: WorkspaceId | null): void;
  /** Places the native preview over this rectangle; null hides it. */
  setBounds(bounds: PreviewBounds | null): void;
  /** A still image of the visible page as a data URL, or null. */
  capture(): Promise<string | null>;
  reload(): Promise<void>;
  /** Loads a local address in the shown workspace's preview; it holds until another is entered. */
  open(url: string): Promise<CommandResult>;
  back(): Promise<void>;
  forward(): Promise<void>;
  toggleDevTools(): Promise<void>;
  /** Forgets the errors the shown page reported. */
  clearErrors(): Promise<void>;
  /** Starts or ends picking an element in the shown page; fails while its developer tools are open. */
  inspect(on: boolean): Promise<CommandResult>;
  /**
   * The message for the agent about the picked element: the note, what the element is and a
   * screenshot saved in the workspace's checkout.
   */
  inspectPrompt(request: {
    readonly note: string;
    readonly viewport: Viewport;
  }): Promise<CommandResult<string>>;
  onChanged(listener: () => void): () => void;
}

export interface SettingsApi {
  get(): Promise<Settings>;
  /** Changes what is given and answers with every setting as it now is. */
  set(change: SettingsChange): Promise<CommandResult<Settings>>;
}

export interface SettingsChange {
  readonly theme?: Theme;
  readonly agent?: AgentId;
  readonly agentArgs?: { readonly id: AgentId; readonly text: string };
  /** Changes one agent's launch choices; a model or effort of null returns to its own default. */
  readonly agentLaunch?: {
    readonly id: AgentId;
    readonly model?: string | null;
    readonly effort?: string | null;
    readonly fast?: boolean;
    readonly access?: 'full' | 'ask';
  };
  /** The appearance fields to change; the others keep their values. */
  readonly appearance?: Partial<Appearance>;
  /** The notification choices to change; the others keep their values. */
  readonly notify?: Partial<NotifySettings>;
  /** Whether new sessions keep running after Disnodo quits. */
  readonly persistentSessions?: boolean;
}

/** The narrow API the preload script exposes to the renderer as `window.disnodo`. */
export interface DisnodoApi {
  readonly platform: Platform;
  readonly terminal: TerminalApi;
  readonly preview: PreviewApi;
  readonly workspaces: WorkspaceApi;
  readonly settings: SettingsApi;
  toggleDevTools(): Promise<void>;
  /** Quits, and ends every session, including those that would keep running. */
  quitAndStopAll(): Promise<void>;
  /**
   * Opens an `http` or `https` address in the default browser. The runtime refuses anything
   * else, in words for the user.
   */
  openLink(address: string): Promise<CommandResult>;
  /** Commands triggered by shortcuts pressed while a native view had focus. */
  onCommand(listener: (command: CommandId) => void): () => void;
  /** Tells a developer who is elsewhere; the runtime drops it while the window has focus. */
  notify(notification: DesktopNotification): void;
  /** The developer clicked a notification, and the window has come up. */
  onNotificationClicked(listener: (target: NotificationTarget) => void): () => void;
}
