import { contextBridge, ipcRenderer } from 'electron';
import { channels } from '../shared/ipc';
import type { TerminalEvent } from '../shared/terminal';
import type { DisnodoApi } from './api';

const platform = process.platform;

// Runtime → renderer messages follow the contract in shared/ipc.ts.
const terminalEventListeners = new Set<(event: TerminalEvent) => void>();
const terminalChangedListeners = new Set<() => void>();
ipcRenderer.on(channels.terminalEvent, (_event, payload: TerminalEvent) => {
  for (const listener of terminalEventListeners) listener(payload);
});
ipcRenderer.on(channels.terminalChanged, () => {
  for (const listener of terminalChangedListeners) listener();
});

function subscribe<Listener>(listeners: Set<Listener>, listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const api: DisnodoApi = {
  platform:
    platform === 'darwin' || platform === 'linux' || platform === 'win32' ? platform : 'other',
  terminal: {
    create: (request) => ipcRenderer.invoke(channels.terminalCreate, request),
    list: () => ipcRenderer.invoke(channels.terminalList),
    attach: (id) => ipcRenderer.invoke(channels.terminalAttach, { id }),
    detach: (id) => ipcRenderer.invoke(channels.terminalDetach, { id }),
    input: (id, data) => {
      ipcRenderer.send(channels.terminalInput, { id, data });
    },
    resize: (id, size) => {
      ipcRenderer.send(channels.terminalResize, { id, size });
    },
    ack: (id, chars) => {
      ipcRenderer.send(channels.terminalAck, { id, chars });
    },
    kill: (id) => ipcRenderer.invoke(channels.terminalKill, { id }),
    close: (id) => ipcRenderer.invoke(channels.terminalClose, { id }),
    onEvent: (listener) => subscribe(terminalEventListeners, listener),
    onChanged: (listener) => subscribe(terminalChangedListeners, listener),
  },
};

contextBridge.exposeInMainWorld('disnodo', api);
