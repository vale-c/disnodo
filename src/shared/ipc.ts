import type { CommandId } from './keymap';
import type { TerminalEvent, TerminalSessionId, TerminalSize } from './terminal';
import type { WorkspaceId } from './workspace';
import type { AgentId } from './agents';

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
  terminalServers: 'terminal:servers',
  terminalEvent: 'terminal:event',
  terminalChanged: 'terminal:changed',
  projectList: 'project:list',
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
  workspaceRemoval: 'workspace:removal',
  workspaceDelete: 'workspace:delete',
  workspaceChanges: 'workspace:changes',
  workspaceCommits: 'workspace:commits',
  workspaceDiscardFile: 'workspace:discard-file',
  workspaceFiles: 'workspace:files',
  workspaceReadFile: 'workspace:read-file',
  workspaceWriteFile: 'workspace:write-file',
  /** So quitting can ask before losing unsaved edits. */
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
  workspaceReveal: 'workspace:reveal',
  workspaceOpenPage: 'workspace:open-page',
  workspaceOpenInEditor: 'workspace:open-in-editor',
  agentList: 'agent:list',
  agentDiagnose: 'agent:diagnose',
  settingsGet: 'settings:get',
  settingsSet: 'settings:set',
  editorList: 'editor:list',
  editorChoose: 'editor:choose',
  workspaceChanged: 'workspace:changed',
  workspaceOutputChanged: 'workspace:output-changed',
  appToggleDevTools: 'app:toggle-dev-tools',
  appQuitAndStopAll: 'app:quit-and-stop-all',
  /** The runtime decides whether the address is a web one. */
  appOpenLink: 'app:open-link',
  /** A shortcut pressed while a native view had focus. */
  appCommand: 'app:command',
  appNotify: 'app:notify',
  appNotificationClicked: 'app:notification-clicked',
  previewState: 'preview:state',
  previewShow: 'preview:show',
  previewCapture: 'preview:capture',
  previewSetBounds: 'preview:set-bounds',
  previewReload: 'preview:reload',
  previewOpen: 'preview:open',
  previewBack: 'preview:back',
  previewForward: 'preview:forward',
  previewToggleDevTools: 'preview:toggle-dev-tools',
  previewClearErrors: 'preview:clear-errors',
  previewInspect: 'preview:inspect',
  previewInspectPrompt: 'preview:inspect-prompt',
  previewChanged: 'preview:changed',
} as const;

export type CommandResult<T = undefined> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: string };

export type StartOutcome = 'started' | 'no-recipe' | 'needs-approval' | 'no-run-command';

export interface CreateTerminalRequest {
  readonly workspaceId: WorkspaceId;
  readonly size: TerminalSize;
  readonly agent?: AgentId | undefined;
  /** Only with `agent`. */
  readonly prompt?: string | undefined;
  /** The new session replaces it. */
  readonly resume?: TerminalSessionId | undefined;
  /** Never with `agent`. */
  readonly install?: AgentId | undefined;
}

export interface RendererEvents {
  [channels.terminalEvent]: TerminalEvent;
  [channels.terminalChanged]: undefined;
  [channels.workspaceChanged]: undefined;
  [channels.workspaceOutputChanged]: WorkspaceId;
  [channels.previewChanged]: undefined;
  [channels.appCommand]: CommandId;
  [channels.appNotificationClicked]: NotificationTarget;
}

export interface DesktopNotification {
  readonly title: string;
  readonly body: string;
  readonly target: NotificationTarget;
}

export interface NotificationTarget {
  readonly workspaceId: WorkspaceId;
  readonly sessionId?: TerminalSessionId | undefined;
}
