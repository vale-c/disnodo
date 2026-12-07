import type { BrowserWindow } from 'electron';
import { z } from 'zod';
import { channels } from '@shared/ipc';
import type { CommandId } from '@shared/keymap';
import { openInBrowser } from './browser';
import { attempt, type IpcRouter } from './ipc';

const none = z.undefined();
// Longer than any address that opens, so that the refusal is the runtime's and has its words.
const link = z.object({ address: z.string().max(65_536) });

/** Window-level queries and actions that do not belong to a specific subsystem. */
export function registerAppBridge(
  router: IpcRouter,
  window: () => BrowserWindow | undefined,
): void {
  router.handle(channels.appToggleDevTools, none, () => {
    window()?.webContents.toggleDevTools();
  });
  router.handle(channels.appOpenLink, link, ({ address }) => attempt(() => openInBrowser(address)));
}

/** Moves keyboard focus back to the app UI and runs a command there. */
export function forwardCommand(window: BrowserWindow, command: CommandId): void {
  if (window.isDestroyed()) return;
  window.webContents.focus();
  window.webContents.send(channels.appCommand, command);
}
