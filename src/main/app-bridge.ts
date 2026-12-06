import type { BrowserWindow } from 'electron';
import { z } from 'zod';
import { channels } from '@shared/ipc';
import type { CommandId } from '@shared/keymap';
import type { IpcRouter } from './ipc';

const none = z.undefined();

/** Window-level queries and actions that do not belong to a specific subsystem. */
export function registerAppBridge(
  router: IpcRouter,
  window: () => BrowserWindow | undefined,
): void {
  router.handle(channels.appToggleDevTools, none, () => {
    window()?.webContents.toggleDevTools();
  });
}

/** Moves keyboard focus back to the app UI and runs a command there. */
export function forwardCommand(window: BrowserWindow, command: CommandId): void {
  if (window.isDestroyed()) return;
  window.webContents.focus();
  window.webContents.send(channels.appCommand, command);
}
