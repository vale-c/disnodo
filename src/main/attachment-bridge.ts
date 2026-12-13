import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { app, BrowserWindow, dialog, type WebContents } from 'electron';
import { z } from 'zod';
import {
  attachmentLimit,
  screenshotBytes,
  type AttachmentId,
  type AttachmentTarget,
} from '@shared/attachments';
import { ipc } from '@shared/ipc';
import type { TerminalSessionId } from '@shared/terminal';
import type { ProjectId } from '@shared/workspace';
import type { TerminalHost } from '../core/terminal/terminal-host';
import { WorkspaceError } from '../core/workspace/errors';
import { Catalog } from '../core/workspace/catalog';
import type { WorkspaceManager } from '../core/workspace/manager';
import { readAttachmentClipboard } from './attachment-clipboard';
import { AttachmentStorage } from './attachment-storage';
import { Attachments, fileReference, validate, type AttachmentPage } from './attachments';
import { attempt, type IpcRouter } from './ipc';
import type { TerminalLauncher } from './terminal-bridge';

const projectId = z
  .uuid()
  .transform((id) => id as ProjectId)
  .nullable();
const sessionId = z.uuid().transform((id) => id as TerminalSessionId);
export const draftIdSchema = z
  .string()
  .regex(/^[\w-]{1,80}$/)
  .optional();
const targetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('draft'), projectId, draftId: draftIdSchema }),
  z.object({ kind: z.literal('terminal'), sessionId }),
]);
const inputSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('path'), path: z.string().min(1).max(4_096) }),
  z.object({
    kind: z.literal('screenshot'),
    bytes: z
      .instanceof(Uint8Array)
      .refine((bytes) => bytes.length > 0 && bytes.length <= screenshotBytes),
  }),
]);
export const attachmentIds = z
  .array(z.uuid().transform((id) => id as AttachmentId))
  .min(1)
  .max(attachmentLimit)
  .refine((ids) => new Set(ids).size === ids.length);

interface Focus {
  readonly id: TerminalSessionId;
}

export async function registerAttachmentBridge(
  router: IpcRouter,
  db: DatabaseSync,
  host: TerminalHost,
  workspaces: WorkspaceManager,
) {
  const catalog = new Catalog(db);
  const storage = new AttachmentStorage(join(app.getPath('userData'), 'attachments'));
  const keptIds = db
    .prepare('SELECT id FROM kept_sessions')
    .all()
    .flatMap(({ id }) => (typeof id === 'string' ? [id] : []));
  await storage.sweep(new Set(keptIds));
  const files = new Attachments(storage, app.getPath('temp'));
  const projectExists = (id: ProjectId | null) => id === null || catalog.project(id) !== undefined;
  workspaces.onChange(() => {
    files.dropForgottenDrafts(projectExists);
  });
  const pages = new WeakMap<WebContents, AttachmentPage>();
  const focused = new WeakMap<WebContents, Focus>();
  const pasting = new Set<TerminalSessionId>();

  const scope = (contents: WebContents, destination: AttachmentTarget) => {
    const target =
      destination.kind === 'draft' && destination.draftId !== undefined
        ? { ...destination, projectId: null }
        : destination;
    let page = pages.get(contents);
    if (!page?.open) {
      page = { open: true };
      pages.set(contents, page);
      const current = page;
      const endPage = () => {
        files.dropPage(current);
        focused.delete(contents);
        contents.off('did-navigate', endPage);
        contents.off('render-process-gone', endPage);
        contents.off('destroyed', endPage);
      };
      contents.on('did-navigate', endPage);
      contents.on('render-process-gone', endPage);
      contents.on('destroyed', endPage);
    }
    return {
      page,
      target,
      active: () => page.open && (target.kind !== 'draft' || projectExists(target.projectId)),
    };
  };

  router.handle(
    ipc.attachments.prepare,
    z.tuple([targetSchema, z.array(inputSchema).min(1).max(attachmentLimit)]),
    ([target, inputs], contents) =>
      attempt(() => {
        if (
          target.kind === 'terminal' &&
          (focused.get(contents)?.id !== target.sessionId ||
            !host.get(target.sessionId)?.info.agent)
        )
          throw new WorkspaceError('Focus the running agent to paste attachments.');
        return files.prepare(scope(contents, target), inputs, 'transfer');
      }),
  );
  router.handle(
    ipc.attachments.pick,
    z.tuple([projectId, draftIdSchema]),
    ([projectId, draftId], contents) =>
      attempt(async () => {
        const owner = scope(contents, { kind: 'draft', projectId, draftId });
        const window = BrowserWindow.fromWebContents(contents);
        const options: Electron.OpenDialogOptions = {
          title: 'Attach files',
          properties: ['openFile', 'multiSelections'],
        };
        const { canceled, filePaths } = await (window
          ? dialog.showOpenDialog(window, options)
          : dialog.showOpenDialog(options));
        if (canceled) return [];
        if (filePaths.length > attachmentLimit)
          throw new WorkspaceError(`Attach up to ${attachmentLimit} files at a time.`);
        return files.prepare(
          owner,
          filePaths.map((path) => ({ kind: 'path', path })),
          'picker',
        );
      }),
  );
  router.handle(
    ipc.attachments.check,
    z.tuple([projectId, attachmentIds, draftIdSchema]),
    ([projectId, ids, draftId], contents) =>
      attempt(() =>
        files.use(scope(contents, { kind: 'draft', projectId, draftId }), ids, () =>
          Promise.resolve(),
        ),
      ),
  );
  router.handle(
    ipc.attachments.discard,
    z.tuple([targetSchema, attachmentIds]),
    ([target, ids], contents) => files.discard(scope(contents, target), ids),
  );
  router.on(ipc.attachments.focus, z.tuple([sessionId.nullable()]), ([id], contents) => {
    if (id === null) focused.delete(contents);
    else focused.set(contents, { id });
  });

  router.handle(ipc.attachments.clipboard, z.tuple([sessionId]), ([id], contents) =>
    attempt(async () => {
      const focus = focused.get(contents);
      const session = host.get(id);
      if (focus?.id !== id || !contents.isFocused() || !session?.info.agent)
        throw new WorkspaceError('Focus the running agent to paste attachments.');
      const owner = scope(contents, { kind: 'terminal', sessionId: id });
      const read = await readAttachmentClipboard();
      if (focused.get(contents) !== focus || !contents.isFocused() || host.get(id) !== session)
        throw new WorkspaceError('The terminal changed before the paste finished.');
      if (read.kind === 'text') return read;
      const items = await files.prepare(owner, read.inputs, 'transfer');
      return { kind: 'files', items } as const;
    }),
  );

  router.handle(ipc.attachments.paste, z.tuple([sessionId, attachmentIds]), ([id, ids], contents) =>
    attempt(async () => {
      const session = host.get(id);
      const focus = focused.get(contents);
      if (session === undefined || focus?.id !== id || pasting.has(id))
        throw new WorkspaceError('Focus the running agent to paste attachments.');
      const current = () =>
        host.get(id) === session && focused.get(contents) === focus && contents.isFocused();
      pasting.add(id);
      try {
        await files.use(scope(contents, { kind: 'terminal', sessionId: id }), ids, (entries) => {
          let inserted = 0;
          for (const entry of entries) {
            // A whole image path in its own paste lets the CLI turn it into an image.
            const ref = fileReference(entry);
            const text = entry.descriptor.kind === 'image' ? ref : ` ${ref} `;
            files.deliver([entry], id, () => {
              if (!current() || !session.pasteAttachment(text)) {
                throw new WorkspaceError(
                  inserted > 0
                    ? 'Some attachments were pasted. Focus the running agent before pasting the rest.'
                    : 'Focus a running agent that is ready to paste attachments.',
                );
              }
            });
            inserted += 1;
          }
          return Promise.resolve();
        });
      } finally {
        pasting.delete(id);
      }
    }),
  );

  return {
    close: (id: TerminalSessionId) => files.close(id),
    start: (
      contents: WebContents,
      ids: AttachmentId[],
      draftId: string | undefined,
      request: Parameters<TerminalLauncher>[0],
      launch: TerminalLauncher,
    ) => {
      const projectId = catalog.workspace(request.workspaceId)?.projectId;
      if (projectId === undefined) throw new WorkspaceError('That task is no longer in Disnodo.');
      const owner = scope(contents, { kind: 'draft', projectId, draftId });
      return files.use(owner, ids, async (entries) => {
        const references = entries.map((entry) => `- ${fileReference(entry)}`).join('\n');
        const prompt = request.prompt
          ? `${request.prompt}\n\nAttachments:\n${references}`
          : `Attachments:\n${references}`;
        const options = await launch({ ...request, prompt, withAttachments: true });
        await Promise.all(entries.map(validate));
        if (workspaces.taskPath(request.workspaceId) !== options.cwd)
          throw new WorkspaceError('The task checkout changed while preparing attachments.');
        if (!owner.active())
          throw new WorkspaceError('This attachment destination is no longer open.');
        if (options.id === undefined)
          throw new Error('The agent launcher did not assign a session.');
        return files.deliver(entries, options.id, () => host.create(options));
      });
    },
  };
}

export type AttachmentBridge = Awaited<ReturnType<typeof registerAttachmentBridge>>;
