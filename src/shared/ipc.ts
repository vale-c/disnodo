import type { AccountId, AccountsState } from './accounts';
import type { AgentId, AgentInfo, ProviderReport } from './agents';
import type {
  Attachment,
  AttachmentId,
  AttachmentInput,
  AttachmentPaste,
  AttachmentTarget,
} from './attachments';
import type { EditorAvailability, EditorId } from './editor';
import type { CommandId, Platform } from './keymap';
import type { PreviewBounds, PreviewState, Viewport } from './preview';
import type { NotifySettings, Settings, Theme } from './settings';
import type {
  AgentDelivery,
  TerminalEvent,
  TerminalServer,
  TerminalSessionId,
  TerminalSessionInfo,
  TerminalSize,
} from './terminal';
import type { ThemeFile } from './theme-file';
import type { CommunityThemePack, ThemePack } from './community-themes';
import type { Appearance } from './appearance';
import type { UpdateState } from './updates';
import type { UsageReading } from './usage';
import type {
  BranchInfo,
  WorkspaceRequest,
  ChangeSummary,
  FileContent,
  FileSave,
  OutputSlice,
  ProjectId,
  ProjectInfo,
  PullRequestInfo,
  RecipeDraft,
  Removal,
  ShipState,
  WorkspaceChanges,
  WorkspaceFiles,
  WorkspaceId,
  WorkspaceInfo,
} from './workspace';

type Kind = 'invoke' | 'send' | 'push';

/** One IPC channel. `call` is never set: it carries the signature `window.disnodo` exposes. */
export interface Route<K extends Kind = Kind, Call = unknown> {
  readonly kind: K;
  readonly channel: string;
  readonly call?: Call;
}

export type Invoke<Args extends unknown[], Result> = Route<
  'invoke',
  (...args: Args) => Promise<Result>
>;
export type Send<Args extends unknown[]> = Route<'send', (...args: Args) => void>;
export type Push<Payload> = Route<'push', (listener: (payload: Payload) => void) => () => void>;

const invoke = <Args extends unknown[] = [], Result = void>(
  channel: string,
): Invoke<Args, Result> => ({ kind: 'invoke', channel });
const send = <Args extends unknown[]>(channel: string): Send<Args> => ({ kind: 'send', channel });
const push = <Payload = undefined>(channel: string): Push<Payload> => ({ kind: 'push', channel });

/** Every channel between the renderer and main, shaped as `window.disnodo`. */
export const ipc = {
  attachments: {
    prepare: invoke<
      [target: AttachmentTarget, inputs: AttachmentInput[]],
      CommandResult<Attachment[]>
    >('attachments:prepare'),
    pick: invoke<
      [project: ProjectId | null, draftId?: string | undefined],
      CommandResult<Attachment[]>
    >('attachments:pick'),
    check: invoke<
      [project: ProjectId | null, ids: AttachmentId[], draftId?: string | undefined],
      CommandResult
    >('attachments:check'),
    discard: invoke<[target: AttachmentTarget, ids: AttachmentId[]]>('attachments:discard'),
    clipboard: invoke<[session: TerminalSessionId], CommandResult<AttachmentPaste>>(
      'attachments:clipboard',
    ),
    focus: send<[session: TerminalSessionId | null]>('attachments:focus'),
    paste: invoke<[session: TerminalSessionId, ids: AttachmentId[]], CommandResult>(
      'attachments:paste',
    ),
  },
  terminal: {
    create: invoke<[request: CreateTerminalRequest], CommandResult<TerminalSessionInfo>>(
      'terminal:create',
    ),
    handoffNote: invoke<[id: TerminalSessionId], CommandResult<string>>('terminal:handoff-note'),
    list: invoke<[], TerminalSessionInfo[]>('terminal:list'),
    servers: invoke<[workspaceId: WorkspaceId], TerminalServer[]>('terminal:servers'),
    /** The first event is a `reset`. */
    attach: invoke<[id: TerminalSessionId]>('terminal:attach'),
    detach: invoke<[id: TerminalSessionId]>('terminal:detach'),
    input: send<[id: TerminalSessionId, data: string]>('terminal:input'),
    /** One character per byte, e.g. legacy mouse reports. */
    inputBinary: send<[id: TerminalSessionId, data: string]>('terminal:input-binary'),
    /** The only way the renderer types text of its own into an agent: main checks it is there. */
    sendToAgent: invoke<[id: TerminalSessionId, text: string], AgentDelivery>(
      'terminal:send-to-agent',
    ),
    resize: send<[id: TerminalSessionId, size: TerminalSize]>('terminal:resize'),
    /** Output the terminal has finished parsing. */
    ack: send<[id: TerminalSessionId, chars: number]>('terminal:ack'),
    kill: invoke<[id: TerminalSessionId]>('terminal:kill'),
    /** False when the user chose to keep a running job. */
    close: invoke<[id: TerminalSessionId], boolean>('terminal:close'),
    /** '' returns to the program's own titles. */
    rename: invoke<[id: TerminalSessionId, name: string]>('terminal:rename'),
    onEvent: push<TerminalEvent>('terminal:event'),
    onChanged: push('terminal:changed'),
  },
  preview: {
    state: invoke<[], PreviewState | null>('preview:state'),
    show: send<[workspaceId: WorkspaceId | null]>('preview:show'),
    /** null hides the native preview. */
    setBounds: send<[bounds: PreviewBounds | null]>('preview:set-bounds'),
    capture: invoke<[], string | null>('preview:capture'),
    reload: invoke('preview:reload'),
    /** Holds for the shown workspace until another is entered. */
    open: invoke<[url: string], CommandResult>('preview:open'),
    back: invoke('preview:back'),
    forward: invoke('preview:forward'),
    toggleDevTools: invoke('preview:toggle-dev-tools'),
    clearErrors: invoke('preview:clear-errors'),
    /** Fails while the page's developer tools are open. */
    inspect: invoke<[on: boolean], CommandResult>('preview:inspect'),
    /** The message for the agent; its screenshot is saved in the workspace's checkout. */
    inspectPrompt: invoke<
      [request: { readonly note: string; readonly viewport: Viewport }],
      CommandResult<string>
    >('preview:inspect-prompt'),
    onChanged: push('preview:changed'),
  },
  workspaces: {
    projects: invoke<[], ProjectInfo[]>('project:list'),
    /** null when the user cancelled. */
    addProject: invoke<[], CommandResult<ProjectInfo | null>>('project:add'),
    cloneProject: invoke<[source: string], CommandResult<ProjectInfo | null>>('project:clone'),
    createProject: invoke<[name: string], CommandResult<ProjectInfo | null>>('project:create'),
    /** The workspace folders left on disk, or null when the user chose to keep a running job. */
    forgetProject: invoke<[id: ProjectId], CommandResult<string[] | null>>('project:forget'),
    /** Refused unless the file is still at `revision`. */
    saveRecipe: invoke<
      [projectId: ProjectId, recipe: RecipeDraft, revision: string | null],
      CommandResult
    >('recipe:save'),
    approveRecipe: invoke<[projectId: ProjectId, fingerprint: string], CommandResult>(
      'recipe:approve',
    ),
    list: invoke<[], WorkspaceInfo[]>('workspace:list'),
    create: invoke<
      [projectId: ProjectId | null, request: WorkspaceRequest],
      CommandResult<WorkspaceInfo>
    >('workspace:create'),
    branches: invoke<[id: ProjectId], CommandResult<BranchInfo[]>>('workspace:branches'),
    start: invoke<[id: WorkspaceId], CommandResult<StartOutcome>>('workspace:start'),
    stop: invoke<[id: WorkspaceId], CommandResult>('workspace:stop'),
    setup: invoke<[id: WorkspaceId], CommandResult<StartOutcome>>('workspace:setup'),
    /** False when the user chose to keep a running job. */
    archive: invoke<[id: WorkspaceId], CommandResult<boolean>>('workspace:archive'),
    restore: invoke<[id: WorkspaceId], CommandResult>('workspace:restore'),
    forget: invoke<[id: WorkspaceId], CommandResult>('workspace:forget'),
    removal: invoke<[id: WorkspaceId], CommandResult<Removal>>('workspace:removal'),
    changes: invoke<[id: WorkspaceId], CommandResult<WorkspaceChanges>>('workspace:changes'),
    shipState: invoke<[id: WorkspaceId], CommandResult<ShipState>>('workspace:ship-state'),
    /** Commits everything, pushes, and opens a pull request if there is none. */
    ship: invoke<[id: WorkspaceId, message: string | null], CommandResult<ShipState>>(
      'workspace:ship',
    ),
    files: invoke<[id: WorkspaceId], CommandResult<WorkspaceFiles>>('workspace:files'),
    readFile: invoke<[id: WorkspaceId, path: string], CommandResult<FileContent>>(
      'workspace:read-file',
    ),
    /** Refused if the file changed on disk since `version` was read. */
    writeFile: invoke<
      [id: WorkspaceId, path: string, text: string, version: string],
      CommandResult<FileSave>
    >('workspace:write-file'),
    reportUnsaved: send<[paths: readonly string[]]>('files:unsaved'),
    /** Puts the file back as it is on the base branch. */
    discardFile: invoke<[id: WorkspaceId, path: string], CommandResult>('workspace:discard-file'),
    changeSummaries: invoke<[], Partial<Record<WorkspaceId, ChangeSummary>>>(
      'workspace:change-summaries',
    ),
    pullRequests: invoke<[], Partial<Record<WorkspaceId, PullRequestInfo>>>(
      'workspace:pull-requests',
    ),
    /** The branch stays. `discard` fingerprints the changes the user agreed to lose. */
    delete: invoke<[id: WorkspaceId, discard: string | null], CommandResult>('workspace:delete'),
    rename: invoke<[id: WorkspaceId, name: string], CommandResult>('workspace:rename'),
    retitle: invoke<[id: WorkspaceId, title: string], CommandResult>('workspace:retitle'),
    move: invoke<[id: WorkspaceId, towards: 'start' | 'end'], CommandResult>('workspace:move'),
    reveal: invoke<[id: WorkspaceId], CommandResult>('workspace:reveal'),
    openPage: invoke<[id: WorkspaceId], CommandResult>('workspace:open-page'),
    /** A successful launch remembers the editor. */
    openInEditor: invoke<[id: WorkspaceId, editor: EditorId], CommandResult>(
      'workspace:open-in-editor',
    ),
    output: invoke<[id: WorkspaceId, since: number], OutputSlice>('workspace:output'),
    agents: invoke<[], AgentInfo[]>('agent:list'),
    /** `again` reads the login shell's PATH afresh, for an agent installed since. */
    diagnoseAgents: invoke<[again?: boolean | undefined], ProviderReport>('agent:diagnose'),
    editors: invoke<[], EditorAvailability>('editor:list'),
    onChanged: push('workspace:changed'),
    onOutput: push<WorkspaceId>('workspace:output-changed'),
  },
  settings: {
    get: invoke<[], Settings>('settings:get'),
    pickTheme: invoke<[workspace: WorkspaceId | null], CommandResult<ThemeFile | null>>(
      'settings:pick-theme',
    ),
    searchThemes: invoke<[query: string], CommandResult<readonly CommunityThemePack[]>>(
      'settings:search-themes',
    ),
    loadThemePack: invoke<[namespace: string, name: string], CommandResult<ThemePack>>(
      'settings:load-theme-pack',
    ),
    set: invoke<[change: SettingsChange], CommandResult<Settings>>('settings:set'),
    completionAudio: invoke<[], ArrayBuffer | null>('settings:completion-audio'),
  },
  updates: {
    state: invoke<[], UpdateState>('updates:state'),
    check: invoke('updates:check'),
    download: invoke('updates:download'),
    restart: invoke('updates:restart'),
    onChanged: push<UpdateState>('updates:changed'),
  },
  accounts: {
    /** What is known now. Runs no CLI. */
    state: invoke<[], AccountsState>('accounts:state'),
    /** Returns at once; each answer comes through `onChanged`. `several`: agents with a choice to show, once. */
    check: invoke<[scope: 'all' | 'several']>('accounts:check'),
    /** New sessions start with it; running ones keep theirs. */
    use: invoke<[agent: AgentId, account: AccountId], CommandResult>('accounts:use'),
    /** '' returns to the account's identity. */
    rename: invoke<[agent: AgentId, account: AccountId, name: string], CommandResult>(
      'accounts:rename',
    ),
    /** null adds an account. False when the user chose to keep the sign-in that is there. */
    signIn: invoke<[agent: AgentId, account: AccountId | null], CommandResult<boolean>>(
      'accounts:sign-in',
    ),
    /** A code that the provider's page gave the user. Never stored or logged. */
    answer: invoke<[code: string]>('accounts:answer'),
    /** Also clears a failed one. */
    cancelSignIn: invoke('accounts:cancel-sign-in'),
    /** Of the default account. False when the user chose to keep it. */
    signOut: invoke<[agent: AgentId], CommandResult<boolean>>('accounts:sign-out'),
    remove: invoke<[agent: AgentId, account: AccountId], CommandResult<boolean>>('accounts:remove'),
    onChanged: push('accounts:changed'),
  },
  usage: {
    /** The last readings. Runs no CLI. */
    state: invoke<[], readonly UsageReading[]>('usage:state'),
    /** Returns at once; each agent reports through `onChanged` as it answers. */
    refresh: invoke<[scope: 'all' | 'stale']>('usage:refresh'),
    onChanged: push('usage:changed'),
  },
  /** In the default browser; anything but http and https is refused in words for the user. */
  openLink: invoke<[address: string], CommandResult>('app:open-link'),
  /** A shortcut pressed while a native view had focus. */
  onCommand: push<CommandId>('app:command'),
  /** Dropped while the window has focus. */
  notify: send<[notification: DesktopNotification]>('app:notify'),
  onNotificationClicked: push<NotificationTarget>('app:notification-clicked'),
};

type Client<Table> = {
  readonly [Key in keyof Table]: Table[Key] extends Route<Kind, infer Call>
    ? Call
    : Client<Table[Key]>;
};

export type DisnodoApi = Omit<Client<typeof ipc>, 'attachments'> & {
  readonly platform: Platform;
  readonly attachments: Omit<Client<typeof ipc>['attachments'], 'prepare' | 'clipboard'>;
  readonly attachClipboard: Client<typeof ipc>['attachments']['clipboard'];
  readonly attachTransfer: (target: AttachmentTarget) => Promise<CommandResult<Attachment[]>>;
};

export type CommandResult<T = void> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: string };

export type StartOutcome = 'started' | 'no-recipe' | 'needs-approval' | 'no-run-command';

export interface CreateTerminalRequest {
  readonly workspaceId: WorkspaceId;
  readonly size: TerminalSize;
  readonly agent?: AgentId | undefined;
  /** Absent means the one active when the session starts. A resumed session keeps its own. */
  readonly account?: AccountId | undefined;
  /** Only with `agent`. */
  readonly prompt?: string | undefined;
  readonly attachmentIds?: AttachmentId[] | undefined;
  readonly attachmentDraftId?: string | undefined;
  /** Starts a different agent in the same task as this source. */
  readonly handoffFrom?: TerminalSessionId | undefined;
  /** The new session replaces it. */
  readonly resume?: TerminalSessionId | undefined;
  /** Never with `agent`. */
  readonly install?: AgentId | undefined;
}

export interface SettingsChange {
  readonly theme?: Theme | undefined;
  readonly agent?: AgentId | undefined;
  readonly agentArgs?: { readonly id: AgentId; readonly text: string } | undefined;
  /** A model or effort of null returns to the agent's own default. */
  readonly agentLaunch?:
    | {
        readonly id: AgentId;
        readonly model?: string | null | undefined;
        readonly effort?: string | null | undefined;
        readonly fast?: boolean | undefined;
        readonly access?: 'full' | 'ask' | undefined;
      }
    | undefined;
  readonly appearance?: Partial<Appearance> | undefined;
  readonly notify?: Partial<Omit<NotifySettings, 'customSoundName'>> | undefined;
  readonly customSound?: { readonly name: string; readonly bytes: ArrayBuffer } | null | undefined;
}

export interface DesktopNotification {
  readonly title: string;
  readonly body: string;
  readonly target: NotificationTarget;
  readonly silent?: boolean;
}

export interface NotificationTarget {
  readonly workspaceId: WorkspaceId;
  readonly sessionId?: TerminalSessionId | undefined;
}
