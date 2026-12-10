import { z } from 'zod';
import type { WorkspaceManager } from '../core/workspace/manager';
import { ipc } from '@shared/ipc';
import { isPreviewableUrl, minimumZoom, viewports } from '@shared/preview';
import type { WorkspaceId } from '@shared/workspace';
import { attempt, type IpcRouter } from './ipc';
import type { PreviewController, PreviewTarget } from './preview';

const coordinate = z.number();
const bounds = z.tuple([
  z
    .object({
      x: coordinate,
      y: coordinate,
      width: coordinate.min(0),
      height: coordinate.min(0),
      zoom: z.number().min(minimumZoom).max(1),
    })
    .nullable(),
]);
const none = z.tuple([]);
const workspaceId = z.tuple([
  z
    .uuid()
    .transform((id) => id as WorkspaceId)
    .nullable(),
]);
const inspectRequest = z.tuple([
  z.object({ note: z.string().max(10_000), viewport: z.enum(viewports) }),
]);
// The preview never loads anything but a local address, whatever the window asks.
const address = z.tuple([z.string().max(2_048).refine(isPreviewableUrl, 'Not a local address')]);

/**
 * Points the window's preview at the shown workspace's page. Returns the current target, for a
 * window opened later.
 */
export function registerPreviewBridge(
  router: IpcRouter,
  manager: WorkspaceManager,
  preview: () => PreviewController | undefined,
): () => PreviewTarget | null {
  let shown: WorkspaceId | null = null;
  let target: PreviewTarget | null = null;
  // An address entered by hand holds over the service's page, so a server started by hand
  // previews too and a route stays when the service moves.
  const entered = new Map<WorkspaceId, string>();
  const targetFor = (id: WorkspaceId, url: string) => ({
    url,
    // One per workspace, so workspaces never share cookies or storage.
    partition: `persist:workspace-${id}`,
  });

  const sync = () => {
    const state = shown === null ? undefined : manager.environmentState(shown);
    const url =
      (shown === null ? undefined : entered.get(shown)) ??
      (state?.phase === 'running' ? state.page?.url : undefined);
    target = shown !== null && url ? targetFor(shown, url) : null;
    preview()?.setTarget(target);
  };
  manager.onChange(sync);

  router.on(ipc.preview.show, workspaceId, ([id]) => {
    shown = id;
    sync();
  });
  router.handle(ipc.preview.open, address, ([url]) =>
    attempt(() => {
      if (shown === null) return;
      entered.set(shown, url);
      target = targetFor(shown, url);
      preview()?.open(target);
    }),
  );
  router.handle(ipc.preview.state, none, () => preview()?.state ?? null);
  router.on(ipc.preview.setBounds, bounds, ([value]) => {
    preview()?.setBounds(value);
  });
  router.handle(ipc.preview.capture, none, () => preview()?.capture() ?? null);
  router.handle(ipc.preview.reload, none, () => {
    preview()?.reload();
  });
  router.handle(ipc.preview.back, none, () => {
    preview()?.back();
  });
  router.handle(ipc.preview.forward, none, () => {
    preview()?.forward();
  });
  router.handle(ipc.preview.clearErrors, none, () => {
    preview()?.clearErrors();
  });
  router.handle(ipc.preview.toggleDevTools, none, () => {
    preview()?.toggleDevTools();
  });
  router.handle(ipc.preview.inspect, z.tuple([z.boolean()]), ([on]) =>
    attempt(async () => {
      await preview()?.inspect(on);
    }),
  );
  router.handle(ipc.preview.inspectPrompt, inspectRequest, ([{ note, viewport }]) =>
    attempt(async () => {
      const controller = preview();
      if (!controller || shown === null) throw new Error('No page is shown.');
      // The screenshot goes in the checkout, where its agent can read it.
      return controller.inspectPrompt(note, viewport, manager.checkoutPath(shown));
    }),
  );
  return () => target;
}
