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
const onCommand = broadcast(channels.appCommand);

const api: DisnodoApi = {
  platform:
    platform === 'darwin' || platform === 'linux' || platform === 'win32' ? platform : 'other',
  terminal: {
    create: (request) => ipcRenderer.invoke(channels.terminalCreate, request),
    list: () => ipcRenderer.invoke(channels.terminalList),
    attach: (id) => ipcRenderer.invoke(channels.terminalAttach, { id }),
    detach: (id) => ipcRenderer.invoke(channels.terminalDetach, { id }),
    input: (id, data) => {
      ipcRenderer.send(channels.terminalInput, { id, data, binary: false });
    },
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
    onEvent: (listener) => onTerminalEvent(listener),
    onChanged: (listener) =>
      onTerminalChanged(() => {
        listener();
      }),
  },
  preview: {
    state: () => ipcRenderer.invoke(channels.previewState),
    setBounds: (bounds) => {
      ipcRenderer.send(channels.previewSetBounds, bounds);
    },
    capture: () => ipcRenderer.invoke(channels.previewCapture),
    reload: () => ipcRenderer.invoke(channels.previewReload),
    toggleDevTools: () => ipcRenderer.invoke(channels.previewToggleDevTools),
    onChanged: (listener) =>
      onPreviewChanged(() => {
        listener();
      }),
  },
  workspace: () => ipcRenderer.invoke(channels.workspaceCurrent),
  toggleDevTools: () => ipcRenderer.invoke(channels.appToggleDevTools),
  onCommand: (listener) => onCommand(listener),
};

contextBridge.exposeInMainWorld('disnodo', api);
