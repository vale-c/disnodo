import type { WebContents } from 'electron';
import { z } from 'zod';
import { channels } from '@shared/ipc';
import { isPreviewableUrl, minimumZoom, viewports } from '@shared/preview';
import { attempt, type IpcRouter } from './ipc';
import type { WorkspaceId } from '@shared/workspace';
import type { PreviewController } from './preview';

const coordinate = z.number();
const bounds = z
  .object({
    x: coordinate,
    y: coordinate,
    width: coordinate.min(0),
    height: coordinate.min(0),
    zoom: z.number().min(minimumZoom).max(1),
  })
  .nullable();
const none = z.undefined();
const workspaceId = z
  .uuid()
  .transform((id) => id as WorkspaceId)
  .nullable();

const inspectRequest = z.object({
  note: z.string().max(10_000),
  viewport: z.enum(viewports),
});

const address = z.string().max(2_048).refine(isPreviewableUrl, 'Not a local address');

/** Connects the renderer's preview pane to the window's preview controller. */
export function registerPreviewBridge(
  router: IpcRouter,
  preview: () => PreviewController | undefined,
  show: (workspaceId: WorkspaceId | null) => void,
  open: (url: string) => void,
  /** The shown workspace's checkout, where screenshots for its agent go. */
  checkout: () => string,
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
  // Only a local address: the preview never loads anything else, whatever the window asks.
  router.handle(channels.previewOpen, address, (url) =>
    attempt(() => {
      open(url);
    }),
  );
  router.handle(channels.previewBack, none, () => {
    preview()?.back();
  });
  router.handle(channels.previewForward, none, () => {
    preview()?.forward();
  });
  router.handle(channels.previewClearErrors, none, () => {
    preview()?.clearErrors();
  });
  router.handle(channels.previewToggleDevTools, none, () => {
    preview()?.toggleDevTools();
  });
  router.handle(channels.previewInspect, z.boolean(), (on) =>
    attempt(async () => {
      await preview()?.inspect(on);
    }),
  );
  router.handle(channels.previewInspectPrompt, inspectRequest, ({ note, viewport }) =>
    attempt(async () => {
      const controller = preview();
      if (!controller) throw new Error('No page is shown.');
      return controller.inspectPrompt(note, viewport, checkout());
    }),
  );
}

/** Tells the renderer to re-query preview state. */
export function notifyPreviewChanged(contents: WebContents): void {
  if (!contents.isDestroyed()) contents.send(channels.previewChanged);
}
