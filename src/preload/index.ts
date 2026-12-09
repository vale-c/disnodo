import { contextBridge, ipcRenderer } from 'electron';
import { channels, type RendererEvents } from '../shared/ipc';
import type { DisnodoApi } from './api';

const platform = process.platform;

/** Fans one runtime → renderer channel out to subscribers. */
function broadcast<Channel extends keyof RendererEvents>(channel: Channel) {
  type Payload = RendererEvents[Channel];
  const listeners = new Set<(payload: Payload) => void>();
  ipcRenderer.on(channel, (_event, payload: Payload) => {
    for (const listener of listeners) listener(payload);
  });
  return (listener: (payload: Payload) => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
}

const onTerminalEvent = broadcast(channels.terminalEvent);
const onTerminalChanged = broadcast(channels.terminalChanged);
const onPreviewChanged = broadcast(channels.previewChanged);
const onWorkspaceChanged = broadcast(channels.workspaceChanged);
const onWorkspaceOutput = broadcast(channels.workspaceOutputChanged);
const onCommand = broadcast(channels.appCommand);
const onNotificationClicked = broadcast(channels.appNotificationClicked);

const api: DisnodoApi = {
  platform:
    platform === 'darwin' || platform === 'linux' || platform === 'win32' ? platform : 'other',
  terminal: {
    create: (request) => ipcRenderer.invoke(channels.terminalCreate, request),
    list: () => ipcRenderer.invoke(channels.terminalList),
    servers: (workspaceId) => ipcRenderer.invoke(channels.terminalServers, { workspaceId }),
    attach: (id) => ipcRenderer.invoke(channels.terminalAttach, { id }),
    detach: (id) => ipcRenderer.invoke(channels.terminalDetach, { id }),
    input: (id, data) => {
      ipcRenderer.send(channels.terminalInput, { id, data, binary: false });
    },
    sendToAgent: (id, text) => ipcRenderer.invoke(channels.terminalSendToAgent, { id, text }),
    followUp: (id, text, after) =>
      ipcRenderer.invoke(channels.terminalFollowUp, { id, text, after }),
    inputBinary: (id, data) => {
      ipcRenderer.send(channels.terminalInput, { id, data, binary: true });
    },
    resize: (id, size) => {
      ipcRenderer.send(channels.terminalResize, { id, size });
    },
    ack: (id, chars) => {
      ipcRenderer.send(channels.terminalAck, { id, chars });
    },
    kill: (id) => ipcRenderer.invoke(channels.terminalKill, { id }),
    close: (id) => ipcRenderer.invoke(channels.terminalClose, { id }),
    rename: (id, name) => ipcRenderer.invoke(channels.terminalRename, { id, name }),
    onEvent: (listener) => onTerminalEvent(listener),
    onChanged: (listener) =>
      onTerminalChanged(() => {
        listener();
      }),
  },
  preview: {
    state: () => ipcRenderer.invoke(channels.previewState),
    show: (workspaceId) => {
      ipcRenderer.send(channels.previewShow, workspaceId);
    },
    setBounds: (bounds) => {
      ipcRenderer.send(channels.previewSetBounds, bounds);
    },
    capture: () => ipcRenderer.invoke(channels.previewCapture),
    reload: () => ipcRenderer.invoke(channels.previewReload),
    open: (url) => ipcRenderer.invoke(channels.previewOpen, url),
    back: () => ipcRenderer.invoke(channels.previewBack),
    forward: () => ipcRenderer.invoke(channels.previewForward),
    toggleDevTools: () => ipcRenderer.invoke(channels.previewToggleDevTools),
    clearErrors: () => ipcRenderer.invoke(channels.previewClearErrors),
    inspect: (on) => ipcRenderer.invoke(channels.previewInspect, on),
    inspectPrompt: (request) => ipcRenderer.invoke(channels.previewInspectPrompt, request),
    onChanged: (listener) =>
      onPreviewChanged(() => {
        listener();
      }),
  },
  workspaces: {
    projects: () => ipcRenderer.invoke(channels.projectList),
    addProject: () => ipcRenderer.invoke(channels.projectAdd),
    cloneProject: (source) => ipcRenderer.invoke(channels.projectClone, { source }),
    createProject: (name) => ipcRenderer.invoke(channels.projectCreate, { name }),
    forgetProject: (id) => ipcRenderer.invoke(channels.projectForget, { id }),
    saveRecipe: (projectId, recipe, revision) =>
      ipcRenderer.invoke(channels.recipeSave, { projectId, recipe, revision }),
    approveRecipe: (projectId, fingerprint) =>
      ipcRenderer.invoke(channels.recipeApprove, { projectId, fingerprint }),
    list: () => ipcRenderer.invoke(channels.workspaceList),
    create: (projectId, name, branch, numbered) =>
      ipcRenderer.invoke(channels.workspaceCreate, { projectId, name, branch, numbered }),
    branches: (id) => ipcRenderer.invoke(channels.workspaceBranches, { id }),
    start: (id) => ipcRenderer.invoke(channels.workspaceStart, { id }),
    stop: (id) => ipcRenderer.invoke(channels.workspaceStop, { id }),
    setup: (id) => ipcRenderer.invoke(channels.workspaceSetup, { id }),
    archive: (id) => ipcRenderer.invoke(channels.workspaceArchive, { id }),
    restore: (id) => ipcRenderer.invoke(channels.workspaceRestore, { id }),
    forget: (id) => ipcRenderer.invoke(channels.workspaceForget, { id }),
    changes: (id) => ipcRenderer.invoke(channels.workspaceChanges, { id }),
    commits: (id) => ipcRenderer.invoke(channels.workspaceCommits, { id }),
    shipState: (id) => ipcRenderer.invoke(channels.workspaceShipState, { id }),
    ship: (id, message) => ipcRenderer.invoke(channels.workspaceShip, { id, message }),
    pullRequestFailures: (id) => ipcRenderer.invoke(channels.workspacePullRequestFailures, { id }),
    pullRequestReview: (id) => ipcRenderer.invoke(channels.workspacePullRequestReview, { id }),
    files: (id) => ipcRenderer.invoke(channels.workspaceFiles, { id }),
    readFile: (id, path) => ipcRenderer.invoke(channels.workspaceReadFile, { id, path }),
    writeFile: (id, path, text, version) =>
      ipcRenderer.invoke(channels.workspaceWriteFile, { id, path, text, version }),
    reportUnsaved: (paths) => {
      ipcRenderer.send(channels.filesUnsaved, paths);
    },
    discardFile: (id, path) => ipcRenderer.invoke(channels.workspaceDiscardFile, { id, path }),
    changeSummaries: () => ipcRenderer.invoke(channels.workspaceChangeSummaries),
    pullRequests: () => ipcRenderer.invoke(channels.workspacePullRequests),
    removal: (id) => ipcRenderer.invoke(channels.workspaceRemoval, { id }),
    delete: (id, discard) => ipcRenderer.invoke(channels.workspaceDelete, { id, discard }),
    rename: (id, name) => ipcRenderer.invoke(channels.workspaceRename, { id, name }),
    move: (id, towards) => ipcRenderer.invoke(channels.workspaceMove, { id, towards }),
    reveal: (id) => ipcRenderer.invoke(channels.workspaceReveal, { id }),
    openPage: (id) => ipcRenderer.invoke(channels.workspaceOpenPage, { id }),
    openInEditor: (id, editor) =>
      ipcRenderer.invoke(channels.workspaceOpenInEditor, { id, editor }),
    output: (id, since) => ipcRenderer.invoke(channels.workspaceOutput, { id, since }),
    agents: () => ipcRenderer.invoke(channels.agentList),
    diagnoseAgents: (again?: boolean) =>
      ipcRenderer.invoke(channels.agentDiagnose, again ? { again } : undefined),
    editors: () => ipcRenderer.invoke(channels.editorList),
    chooseEditor: (editor) => ipcRenderer.invoke(channels.editorChoose, { editor }),
    onChanged: (listener) =>
      onWorkspaceChanged(() => {
        listener();
      }),
    onOutput: (listener) => onWorkspaceOutput(listener),
  },
  settings: {
    get: () => ipcRenderer.invoke(channels.settingsGet),
    set: (change) => ipcRenderer.invoke(channels.settingsSet, change),
  },
  toggleDevTools: () => ipcRenderer.invoke(channels.appToggleDevTools),
  quitAndStopAll: () => ipcRenderer.invoke(channels.appQuitAndStopAll),
  openLink: (address) => ipcRenderer.invoke(channels.appOpenLink, { address }),
  onCommand: (listener) => onCommand(listener),
  notify: (notification) => {
    ipcRenderer.send(channels.appNotify, notification);
  },
  onNotificationClicked: (listener) => onNotificationClicked(listener),
};

contextBridge.exposeInMainWorld('disnodo', api);
