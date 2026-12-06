import { homedir } from 'node:os';
import { basename } from 'node:path';
import type { BrowserWindow } from 'electron';
import { z } from 'zod';
import { channels, type WorkspaceSummary } from '@shared/ipc';
import type { CommandId } from '@shared/keymap';
import type { IpcRouter } from './ipc';

const none = z.undefined();

export function summarizeWorkspace(root: string, home = homedir()): WorkspaceSummary {
  const displayPath =
    root === home ? '~' : root.startsWith(`${home}/`) ? `~${root.slice(home.length)}` : root;
  return { name: basename(root) || root, displayPath };
}

/** Window-level queries and actions that do not belong to a specific subsystem. */
export function registerAppBridge(
  router: IpcRouter,
  workspaceRoot: () => string,
  window: () => BrowserWindow | undefined,
): void {
  router.handle(channels.workspaceCurrent, none, () => summarizeWorkspace(workspaceRoot()));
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
