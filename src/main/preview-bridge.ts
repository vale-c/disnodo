import type { WebContents } from 'electron';
import { z } from 'zod';
import { channels } from '@shared/ipc';
import type { IpcRouter } from './ipc';
import type { WorkspaceId } from '@shared/workspace';
import type { PreviewController } from './preview';

const coordinate = z.number();
const bounds = z
  .object({ x: coordinate, y: coordinate, width: coordinate.min(0), height: coordinate.min(0) })
  .nullable();
const none = z.undefined();
const workspaceId = z
  .uuid()
  .transform((id) => id as WorkspaceId)
  .nullable();

/** Connects the renderer's preview pane to the window's preview controller. */
export function registerPreviewBridge(
  router: IpcRouter,
  preview: () => PreviewController | undefined,
  show: (workspaceId: WorkspaceId | null) => void,
): void {
  router.handle(channels.previewState, none, () => preview()?.state ?? null);
  router.on(channels.previewShow, workspaceId, show);
  router.on(channels.previewSetBounds, bounds, (value) => {
    preview()?.setBounds(value);
  });
  router.handle(channels.previewCapture, none, () => preview()?.capture() ?? null);
  router.handle(channels.previewReload, none, () => {
    preview()?.reload();
  });
  router.handle(channels.previewToggleDevTools, none, () => {
    preview()?.toggleDevTools();
  });
}

/** Tells the renderer to re-query preview state. */
export function notifyPreviewChanged(contents: WebContents): void {
  if (!contents.isDestroyed()) contents.send(channels.previewChanged);
}
