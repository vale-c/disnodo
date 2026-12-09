import type { CommandId } from './keymap';
import type { TerminalEvent, TerminalSessionId, TerminalSize } from './terminal';
import type { WorkspaceId } from './workspace';
import type { AgentId } from './agents';

/** Every IPC channel between the renderer and the desktop runtime. */
export const channels = {
  terminalCreate: 'terminal:create',
  terminalList: 'terminal:list',
  terminalAttach: 'terminal:attach',
  terminalDetach: 'terminal:detach',
  terminalInput: 'terminal:input',
  terminalSendToAgent: 'terminal:send-to-agent',
  terminalFollowUp: 'terminal:follow-up',
  terminalResize: 'terminal:resize',
  terminalAck: 'terminal:ack',
  terminalKill: 'terminal:kill',
  terminalClose: 'terminal:close',
  terminalRename: 'terminal:rename',
  /** The local servers a workspace's terminals started. */
  terminalServers: 'terminal:servers',
  /** Runtime → renderer: ordered output for attached sessions. */
  terminalEvent: 'terminal:event',
  /** Runtime → renderer: the session list changed; query it again. */
  terminalChanged: 'terminal:changed',
  projectList: 'project:list',
  /** Asks the user for a folder, then adds the repository it belongs to. */
  projectAdd: 'project:add',
  projectClone: 'project:clone',
  projectCreate: 'project:create',
  projectForget: 'project:forget',
  recipeSave: 'recipe:save',
  recipeApprove: 'recipe:approve',
  workspaceList: 'workspace:list',
  workspaceCreate: 'workspace:create',
  workspaceBranches: 'workspace:branches',
  workspaceStart: 'workspace:start',
  workspaceStop: 'workspace:stop',
  workspaceSetup: 'workspace:setup',
  workspaceArchive: 'workspace:archive',
  workspaceRestore: 'workspace:restore',
  workspaceForget: 'workspace:forget',
  /** What deleting a workspace would remove, for the window to ask about. */
  workspaceRemoval: 'workspace:removal',
  workspaceDelete: 'workspace:delete',
  workspaceChanges: 'workspace:changes',
  workspaceCommits: 'workspace:commits',
  workspaceDiscardFile: 'workspace:discard-file',
  workspaceFiles: 'workspace:files',
  workspaceReadFile: 'workspace:read-file',
  workspaceWriteFile: 'workspace:write-file',
  /** The files with unsaved edits in the window, so quitting can ask before losing them. */
  filesUnsaved: 'files:unsaved',
  workspaceShipState: 'workspace:ship-state',
  workspacePullRequests: 'workspace:pull-requests',
  workspaceShip: 'workspace:ship',
  workspacePullRequestFailures: 'workspace:pull-request-failures',
  workspacePullRequestReview: 'workspace:pull-request-review',
  workspaceChangeSummaries: 'workspace:change-summaries',
  workspaceRename: 'workspace:rename',
  workspaceMove: 'workspace:move',
  workspaceOutput: 'workspace:output',
  /** Opens the workspace's checkout in the system file manager. */
  workspaceReveal: 'workspace:reveal',
  /** Opens the running workspace's page in the default browser. */
  workspaceOpenPage: 'workspace:open-page',
  /** Opens the workspace's checkout in one of the known editors, which becomes the choice. */
  workspaceOpenInEditor: 'workspace:open-in-editor',
  agentList: 'agent:list',
  /** Every known agent: whether it is installed, its version and what Disnodo supports for it. */
  agentDiagnose: 'agent:diagnose',
  settingsGet: 'settings:get',
  settingsSet: 'settings:set',
  editorList: 'editor:list',
  editorChoose: 'editor:choose',
  /** Runtime → renderer: projects or workspaces changed; query them again. */
  workspaceChanged: 'workspace:changed',
  /** Runtime → renderer: a workspace's setup or service output grew. */
  workspaceOutputChanged: 'workspace:output-changed',
  appToggleDevTools: 'app:toggle-dev-tools',
  appQuitAndStopAll: 'app:quit-and-stop-all',
  /** Opens a web address in the default browser. The runtime decides whether it is one. */
  appOpenLink: 'app:open-link',
  /** Runtime → renderer: run an application command (a shortcut pressed in a native view). */
  appCommand: 'app:command',
  /** Shows a desktop notification, unless the window has focus. */
  appNotify: 'app:notify',
  /** Runtime → renderer: the developer clicked a notification; open what it named. */
  appNotificationClicked: 'app:notification-clicked',
  previewState: 'preview:state',
  /** Which workspace's page the preview shows, or none. */
  previewShow: 'preview:show',
  previewCapture: 'preview:capture',
  previewSetBounds: 'preview:set-bounds',
  previewReload: 'preview:reload',
  /** Loads a local address the developer entered for the shown workspace. */
  previewOpen: 'preview:open',
  previewBack: 'preview:back',
  previewForward: 'preview:forward',
  previewToggleDevTools: 'preview:toggle-dev-tools',
  previewClearErrors: 'preview:clear-errors',
  /** Starts or ends picking an element in the page. */
  previewInspect: 'preview:inspect',
  /** The message about the picked element for the agent, with the developer's note. */
  previewInspectPrompt: 'preview:inspect-prompt',
  /** Runtime → renderer: the preview state changed; query it again. */
  previewChanged: 'preview:changed',
} as const;

/** A command that can fail for a reason the user should read. */
export type CommandResult<T = undefined> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: string };

/** Why a start did not happen, when the reason is not visible in the workspace's state. */
export type StartOutcome = 'started' | 'no-recipe' | 'needs-approval' | 'no-run-command';

export interface CreateTerminalRequest {
  readonly workspaceId: WorkspaceId;
  readonly size: TerminalSize;
  /** Starts this agent instead of a plain shell. */
  readonly agent?: AgentId | undefined;
  /** The task the agent starts on, passed as its first prompt. Only with `agent`. */
  readonly prompt?: string | undefined;
  /** A past session to resume in the agent's own way; it replaces that session. */
  readonly resume?: TerminalSessionId | undefined;
  /** Runs this agent's own install command instead, which Disnodo keeps; never with `agent`. */
  readonly install?: AgentId | undefined;
}

/** Payloads the runtime sends to the renderer, by channel. */
export interface RendererEvents {
  [channels.terminalEvent]: TerminalEvent;
  [channels.terminalChanged]: undefined;
  [channels.workspaceChanged]: undefined;
  [channels.workspaceOutputChanged]: WorkspaceId;
  [channels.previewChanged]: undefined;
  [channels.appCommand]: CommandId;
  [channels.appNotificationClicked]: NotificationTarget;
}

/** A desktop notification. Clicking it brings the window up and opens `target`. */
export interface DesktopNotification {
  readonly title: string;
  readonly body: string;
  readonly target: NotificationTarget;
}

export interface NotificationTarget {
  readonly workspaceId: WorkspaceId;
  readonly sessionId?: TerminalSessionId | undefined;
}
