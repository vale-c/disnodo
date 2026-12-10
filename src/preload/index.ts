import { contextBridge, ipcRenderer } from 'electron';
import { ipc, type DisnodoApi, type Route } from '../shared/ipc';
import { platformOf } from '../shared/keymap';

interface Table {
  readonly [key: string]: Route | Table;
}

function bind({ kind, channel }: Route): unknown {
  switch (kind) {
    case 'invoke':
      return (...args: unknown[]) => ipcRenderer.invoke(channel, args);
    case 'send':
      return (...args: unknown[]) => {
        ipcRenderer.send(channel, args);
      };
    case 'push': {
      const listeners = new Set<(payload: unknown) => void>();
      ipcRenderer.on(channel, (_event, payload: unknown) => {
        for (const listener of listeners) listener(payload);
      });
      return (listener: (payload: unknown) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      };
    }
  }
}

function client(table: Table): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(table).map(([key, entry]) => [
      key,
      'channel' in entry ? bind(entry as Route) : client(entry),
    ]),
  );
}

// The walk cannot be typed key by key; `ipc` is what types it.
const api = { platform: platformOf(process.platform), ...client(ipc) } as DisnodoApi;

contextBridge.exposeInMainWorld('disnodo', api);
