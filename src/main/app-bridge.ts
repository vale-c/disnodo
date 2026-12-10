import { Notification, type BrowserWindow } from 'electron';
import { z } from 'zod';
import { ipc } from '@shared/ipc';
import type { TerminalSessionId } from '@shared/terminal';
import type { WorkspaceId } from '@shared/workspace';
import { openInBrowser } from './browser';
import { attempt, send, type IpcRouter } from './ipc';

const none = z.tuple([]);
// Longer than any address that opens, so the refusal is openInBrowser's, in its words.
const link = z.tuple([z.string().max(65_536)]);
const notification = z.tuple([
  z.object({
    title: z.string().max(200),
    body: z.string().max(1_000),
    target: z.object({
      workspaceId: z.uuid().transform((id) => id as WorkspaceId),
      sessionId: z
        .uuid()
        .transform((id) => id as TerminalSessionId)
        .optional(),
    }),
  }),
]);

/** Held so a click still reaches its handler after a garbage collection. */
const shown = new Set<Notification>();

export function registerAppBridge(
  router: IpcRouter,
  window: () => BrowserWindow | undefined,
  quitAndStopAll: () => void,
): void {
  router.handle(ipc.toggleDevTools, none, () => {
    window()?.webContents.toggleDevTools();
  });
  router.handle(ipc.quitAndStopAll, none, () => {
    quitAndStopAll();
  });
  router.handle(ipc.openLink, link, ([address]) => attempt(() => openInBrowser(address)));
  router.on(ipc.notify, notification, ([{ title, body, target }]) => {
    const current = window();
    // The developer is here, and the sidebar already says it.
    if (!current || current.isFocused() || !Notification.isSupported()) return;
    const note = new Notification({ title, body });
    const forget = () => shown.delete(note);
    note.on('click', () => {
      forget();
      if (current.isDestroyed()) return;
      if (current.isMinimized()) current.restore();
      current.show();
      current.focus();
      send(current.webContents, ipc.onNotificationClicked, target);
    });
    note.on('close', forget);
    shown.add(note);
    note.show();
  });
}
