import type { WebContents } from 'electron';
import { z } from 'zod';
import type { CreateTerminalOptions, TerminalHost } from '../core/terminal/terminal-host';
import { ipc } from '@shared/ipc';
import type { TerminalSessionId, TerminalServer, TerminalSize } from '@shared/terminal';
import type { WorkspaceId } from '@shared/workspace';
import { agentIds, canResumeIn, type AgentId } from '@shared/agents';
import { handoffLimit, hasHandoffSource, type HandoffSource } from '@shared/handoff';
import { sessionListeners } from '../core/environment/listeners';
import { WorkspaceError } from '../core/workspace/errors';
import { confirmEnding } from './confirmation';
import { attachmentIds, draftIdSchema, type AttachmentBridge } from './attachment-bridge';
import { StreamingAttachment } from './terminal-stream';
import { attempt, broadcast, coalesce, type IpcRouter } from './ipc';

const sessionId = z.uuid().transform((id) => id as TerminalSessionId);
const size = z.object({ cols: z.number().int().positive(), rows: z.number().int().positive() });
const workspaceId = z.uuid().transform((id) => id as WorkspaceId);
const schemas = {
  create: z.tuple([
    z.object({
      workspaceId,
      size,
      agent: z.enum(agentIds).optional(),
      prompt: z.string().min(1).max(32_000).optional(),
      attachmentIds: attachmentIds.optional(),
      attachmentDraftId: draftIdSchema,
      resume: sessionId.optional(),
      handoffFrom: sessionId.optional(),
      // Installs by the command Disnodo keeps for the agent: never text from the window.
      install: z.enum(agentIds).optional(),
    }),
  ]),
  session: z.tuple([sessionId]),
  servers: z.tuple([workspaceId]),
  rename: z.tuple([sessionId, z.string().max(4_096)]),
  // A large paste arrives as one message.
  input: z.tuple([sessionId, z.string().max(8 * 1024 * 1024)]),
  resize: z.tuple([sessionId, size]),
  sendToAgent: z.tuple([sessionId, z.string().max(200_000)]),
  ack: z.tuple([sessionId, z.number().int().nonnegative()]),
  none: z.tuple([]),
};

export type TerminalLauncher = (request: {
  readonly workspaceId: WorkspaceId;
  readonly size: TerminalSize;
  readonly agent?: AgentId | undefined;
  readonly prompt?: string | undefined;
  readonly withAttachments?: boolean;
  readonly install?: AgentId | undefined;
  readonly handoffFrom?: TerminalSessionId | undefined;
  /** `session` is the past record whose place the new one takes; `id` is the agent's own. */
  readonly resume?:
    { readonly session: TerminalSessionId; readonly id: string; readonly cwd: string } | undefined;
}) => Promise<CreateTerminalOptions>;

export interface TerminalBridge {
  /** True once everything the session started has ended. */
  close(id: TerminalSessionId): Promise<boolean>;
  /** The same, keeping what it leaves, to reopen. */
  endKeeping(id: TerminalSessionId, options?: { keepAgent: boolean }): Promise<boolean>;
}

/** Each web contents holds at most one attachment per session, dropped when its page goes. */
export function registerTerminalBridge(
  router: IpcRouter,
  host: TerminalHost,
  launch: TerminalLauncher,
  files: AttachmentBridge,
  readHandoff: (source: HandoffSource) => Promise<string | null>,
  taskPath: (id: WorkspaceId) => string,
): TerminalBridge {
  const attachments = new Map<WebContents, Map<TerminalSessionId, StreamingAttachment>>();

  const attachmentsFor = (contents: WebContents) => {
    let byId = attachments.get(contents);
    if (!byId) {
      byId = new Map();
      attachments.set(contents, byId);
      const detachAll = () => {
        for (const attachment of byId?.values() ?? []) attachment.detach();
        byId?.clear();
      };
      // On commit, not start: a navigation the window cancels keeps its page and streams.
      contents.on('did-navigate', detachAll);
      contents.on('render-process-gone', detachAll);
      contents.once('destroyed', () => {
        detachAll();
        attachments.delete(contents);
      });
    }
    return byId;
  };

  const requireSession = (id: TerminalSessionId) => {
    const session = host.get(id);
    if (!session) throw new Error(`Unknown terminal ${id}`);
    return session;
  };

  const detach = (id: TerminalSessionId) => {
    for (const byId of attachments.values()) {
      byId.get(id)?.detach();
      byId.delete(id);
    }
  };

  const closing = new Map<TerminalSessionId, Promise<boolean>>();
  const keeping = new Map<TerminalSessionId, Promise<boolean>>();
  const findSession = (id: TerminalSessionId) => host.list().find((session) => session.id === id);
  const close = (id: TerminalSessionId): Promise<boolean> => {
    const current = closing.get(id);
    if (current) return current;
    detach(id);
    const ended = Promise.all([host.close(id), keeping.get(id) ?? true])
      .then(async (results) => {
        if (!results.every(Boolean)) return false;
        await files.close(id);
        return true;
      })
      .finally(() => closing.delete(id));
    closing.set(id, ended);
    return ended;
  };

  const endKeeping: TerminalBridge['endKeeping'] = (id, options) => {
    const current = closing.get(id) ?? keeping.get(id);
    if (current) return current;
    detach(id);
    const ended = host
      .endKeeping(id, options)
      .then(async (ended) => {
        if (ended && !findSession(id)) await files.close(id);
        return ended;
      })
      .finally(() => keeping.delete(id));
    keeping.set(id, ended);
    return ended;
  };

  const reopening = new Set<string>();
  router.handle(ipc.terminal.handoffNote, schemas.session, ([id]) =>
    attempt(async () => {
      const source = findSession(id);
      if (!hasHandoffSource(source))
        throw new WorkspaceError('This conversation cannot be handed off.');
      const note = await readHandoff(source);
      if (!note) throw new WorkspaceError('No saved messages were found for this conversation.');
      return note;
    }),
  );
  router.handle(
    ipc.terminal.create,
    schemas.create,
    ([{ resume, attachmentIds, attachmentDraftId, ...request }], contents) =>
      attempt(async () => {
        if (attachmentIds !== undefined) {
          if (
            request.agent === undefined ||
            resume !== undefined ||
            request.install !== undefined ||
            request.handoffFrom !== undefined ||
            request.prompt?.includes('\0')
          ) {
            throw new WorkspaceError('Attachments require a new agent conversation.');
          }
          return files.start(contents, attachmentIds, attachmentDraftId, request, launch);
        }
        if (request.handoffFrom !== undefined) {
          const source = findSession(request.handoffFrom);
          if (
            !hasHandoffSource(source) ||
            source.workspaceId !== request.workspaceId ||
            request.agent === undefined ||
            (request.agent === source.agent && source.cwd === taskPath(request.workspaceId)) ||
            resume !== undefined ||
            request.install !== undefined ||
            !request.prompt?.trim() ||
            request.prompt.length > handoffLimit ||
            request.prompt.includes('\0')
          ) {
            throw new WorkspaceError('This handoff cannot be started.');
          }
        }
        if (request.install !== undefined && (request.agent !== undefined || resume !== undefined))
          throw new Error('An install runs on its own.');
        if (resume === undefined) {
          const options = await launch(request);
          if (options.cwd !== taskPath(request.workspaceId))
            throw new WorkspaceError('The task folder changed. Start the terminal again.');
          return host.create(options);
        }
        const before = findSession(resume);
        if (
          reopening.has(resume) ||
          before === undefined ||
          before.status.kind === 'running' ||
          before.agent === undefined ||
          before.workspaceId !== request.workspaceId ||
          !canResumeIn(before, taskPath(request.workspaceId))
        ) {
          throw new Error('That conversation cannot be reopened.');
        }
        reopening.add(resume);
        try {
          detach(resume);
          const options = await launch({
            ...request,
            agent: before.agent,
            resume: {
              session: before.id,
              id: before.resumeId,
              cwd: before.resumeFrom ?? before.cwd,
            },
          });
          if (options.cwd !== taskPath(request.workspaceId))
            throw new WorkspaceError('The task folder changed. Reopen the conversation again.');
          return await host.reopen(resume, options);
        } finally {
          reopening.delete(resume);
        }
      }),
  );
  router.handle(ipc.terminal.list, schemas.none, () => host.list());
  router.handle(ipc.terminal.servers, schemas.servers, async ([workspaceId]) => {
    const running = host
      .list()
      .filter(
        (session) => session.workspaceId === workspaceId && session.status.kind === 'running',
      );
    const found = await Promise.all(
      running.map(async (session) => {
        // The shell leads its own session, which every job it starts stays in.
        const pid = session.status.kind === 'running' ? session.status.pid : 0;
        const listeners = await sessionListeners(pid).catch(() => []);
        return listeners.map((listener): TerminalServer => ({
          ...listener,
          sessionId: session.id,
          title: session.title,
        }));
      }),
    );
    return found.flat().sort((a, b) => a.port - b.port);
  });
  router.handle(ipc.terminal.attach, schemas.session, ([id], contents) => {
    const byId = attachmentsFor(contents);
    byId.get(id)?.detach();
    byId.set(id, new StreamingAttachment(id, contents, (sink) => requireSession(id).attach(sink)));
  });
  router.handle(ipc.terminal.detach, schemas.session, ([id], contents) => {
    const byId = attachments.get(contents);
    byId?.get(id)?.detach();
    byId?.delete(id);
  });
  router.on(ipc.terminal.input, schemas.input, ([id, data]) => {
    host.get(id)?.write(data);
  });
  router.on(ipc.terminal.inputBinary, schemas.input, ([id, data]) => {
    host.get(id)?.write(Buffer.from(data, 'latin1'));
  });
  router.handle(
    ipc.terminal.sendToAgent,
    schemas.sendToAgent,
    ([id, text]) =>
      host.get(id)?.sendToAgent(text) ?? ({ sent: false, reason: 'missing' } as const),
  );
  router.on(ipc.terminal.resize, schemas.resize, ([id, size]) => {
    host.get(id)?.resize(size);
  });
  router.on(ipc.terminal.ack, schemas.ack, ([id, chars], contents) => {
    attachments.get(contents)?.get(id)?.ack(chars);
  });
  router.handle(ipc.terminal.kill, schemas.session, ([id]) => {
    requireSession(id).kill();
  });
  router.handle(ipc.terminal.close, schemas.session, async ([id], contents) => {
    const job = await host.get(id)?.foregroundJob();
    if (job !== undefined && !(await confirmEnding(contents, { kind: 'close-terminal', job }))) {
      return false;
    }
    void close(id);
    return true;
  });
  router.handle(ipc.terminal.rename, schemas.rename, ([id, name]) => {
    host.rename(id, name);
  });

  host.onChange(
    coalesce(50, () => {
      broadcast(ipc.terminal.onChanged);
    }),
  );
  return { close, endKeeping };
}
