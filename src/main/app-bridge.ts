import { Notification, type BrowserWindow } from 'electron';
import { z } from 'zod';
import { channels } from '@shared/ipc';
import type { CommandId } from '@shared/keymap';
import type { TerminalSessionId } from '@shared/terminal';
import type { WorkspaceId } from '@shared/workspace';
import { openInBrowser } from './browser';
import { attempt, type IpcRouter } from './ipc';

const none = z.undefined();
// Longer than any address that opens, so that the refusal is the runtime's and has its words.
const link = z.object({ address: z.string().max(65_536) });
const notification = z.object({
  title: z.string().max(200),
  body: z.string().max(1_000),
  target: z.object({
    workspaceId: z.uuid().transform((id) => id as WorkspaceId),
    sessionId: z
      .uuid()
      .transform((id) => id as TerminalSessionId)
      .optional(),
  }),
});

/** Shown notifications, held so a click still reaches its handler after a collection. */
const shown = new Set<Notification>();

/** Window-level queries and actions that do not belong to a specific subsystem. */
export function registerAppBridge(
  router: IpcRouter,
  window: () => BrowserWindow | undefined,
  quitAndStopAll: () => void,
): void {
  router.handle(channels.appToggleDevTools, none, () => {
    window()?.webContents.toggleDevTools();
  });
  router.handle(channels.appQuitAndStopAll, none, () => {
    quitAndStopAll();
  });
  router.handle(channels.appOpenLink, link, ({ address }) => attempt(() => openInBrowser(address)));
  router.on(channels.appNotify, notification, ({ title, body, target }) => {
    const current = window();
    // The developer is here: the sidebar already says it, and nothing should pull at them.
    if (!current || current.isFocused() || !Notification.isSupported()) return;
    // Never steals focus by itself; only the developer's click brings the window up.
    const note = new Notification({ title, body });
    const forget = () => shown.delete(note);
    note.on('click', () => {
      forget();
      if (current.isDestroyed()) return;
      if (current.isMinimized()) current.restore();
      current.show();
      current.focus();
      current.webContents.send(channels.appNotificationClicked, target);
    });
    note.on('close', forget);
    shown.add(note);
    note.show();
  });
}

/** Moves keyboard focus back to the app UI and runs a command there. */
export function forwardCommand(window: BrowserWindow, command: CommandId): void {
  if (window.isDestroyed()) return;
  window.webContents.focus();
  window.webContents.send(channels.appCommand, command);
}
