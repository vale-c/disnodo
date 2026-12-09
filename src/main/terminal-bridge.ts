import { BrowserWindow, type WebContents } from 'electron';
import { z } from 'zod';
import type { CreateTerminalOptions, TerminalHost } from '../core/terminal/terminal-host';
import type { TerminalAttachment, TerminalSink } from '../core/terminal/terminal-session';
import { channels } from '@shared/ipc';
import type {
  AgentDelivery,
  TerminalEvent,
  TerminalSessionId,
  TerminalServer,
  TerminalSize,
} from '@shared/terminal';
import type { WorkspaceId } from '@shared/workspace';
import { agentIds, canResume, type AgentId } from '@shared/agents';
import { followUpGate } from '@shared/follow-up';
import { sessionListeners } from '../core/environment/listeners';
import { confirmEnding } from './confirmation';
import { attempt, type IpcRouter } from './ipc';

const sessionId = z.uuid().transform((id) => id as TerminalSessionId);
const size = z.object({ cols: z.number().int().positive(), rows: z.number().int().positive() });
/** Large pastes arrive as one message; anything beyond this is not keyboard input. */
const maxInputLength = 8 * 1024 * 1024;

const sessionRequest = z.object({ id: sessionId });
const schemas = {
  create: z.object({
    workspaceId: z.uuid().transform((id) => id as WorkspaceId),
    size,
    agent: z.enum(agentIds).optional(),
    prompt: z.string().min(1).max(32_000).optional(),
    // A session from an earlier run whose agent picks up where it left off.
    resume: sessionId.optional(),
    // An agent to install, by the command Disnodo keeps for it: never text from the window.
    install: z.enum(agentIds).optional(),
  }),
  session: sessionRequest,
  servers: z.object({ workspaceId: z.uuid().transform((id) => id as WorkspaceId) }),
  // A program's title can be long, and the user may keep most of it; the session cuts the name.
  rename: z.object({ id: sessionId, name: z.string().max(4_096) }),
  input: z.object({
    id: sessionId,
    data: z.string().max(maxInputLength),
    /** One character per byte, e.g. legacy mouse reports, rather than text. */
    binary: z.boolean(),
  }),
  resize: z.object({ id: sessionId, size }),
  sendToAgent: z.object({ id: sessionId, text: z.string().max(200_000) }),
  followUp: z.object({
    id: sessionId,
    text: z.string().min(1).max(32_000),
    after: z.number().nonnegative().nullable(),
  }),
  ack: z.object({ id: sessionId, chars: z.number().int().nonnegative() }),
  none: z.undefined(),
};

/** Coalesces bursts of session-list changes into one invalidation. */
const invalidationDelayMs = 50;

/** Resolves where and how a requested terminal starts. */
export type TerminalLauncher = (request: {
  readonly workspaceId: WorkspaceId;
  readonly size: TerminalSize;
  readonly agent?: AgentId | undefined;
  readonly prompt?: string | undefined;
  /** Installs this agent with its own install command, in place of a shell or an agent. */
  readonly install?: AgentId | undefined;
  /**
   * Picks up the agent's earlier session by its own id. `session` is the exact past record
   * being resumed, whose place the new session takes.
   */
  readonly resume?: { readonly session: TerminalSessionId; readonly id: string } | undefined;
}) => Promise<CreateTerminalOptions>;

export interface TerminalBridge {
  /**
   * Ends the session and drops every window's attachment to it. Resolves once its process has
   * exited, which a program that ignores the hangup may never do.
   */
  close(id: TerminalSessionId): Promise<void>;
}

/**
 * Connects renderer windows to the terminal host. Output streams on its own
 * channel, batched per event-loop turn; each web contents holds at most one
 * attachment per session and loses them all when its page reloads or closes.
 */
export function registerTerminalBridge(
  router: IpcRouter,
  host: TerminalHost,
  launch: TerminalLauncher,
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
    if (!session) throw new Error(`Unknown terminal session ${id}`);
    return session;
  };

  const close = (id: TerminalSessionId) => {
    for (const byId of attachments.values()) {
      byId.get(id)?.detach();
      byId.delete(id);
    }
    return host.close(id);
  };

  /** Past sessions being resumed now: a second press must not start the agent twice. */
  const resuming = new Set<string>();
  router.handle(channels.terminalCreate, schemas.create, ({ resume, ...request }) =>
    attempt(async () => {
      if (request.install !== undefined && (request.agent !== undefined || resume !== undefined))
        throw new Error('An install runs on its own.');
      if (request.install !== undefined && process.platform === 'win32')
        throw new Error('Installing agents from Disnodo works on macOS and Linux only.');
      if (resume === undefined) return await host.create(await launch(request));
      const past = host.list().find(({ id }) => id === resume);
      if (
        resuming.has(resume) ||
        past?.status.kind !== 'past' ||
        past.agent === undefined ||
        past.workspaceId !== request.workspaceId ||
        !canResume(past)
      ) {
        throw new Error('That session cannot be resumed.');
      }
      resuming.add(resume);
      let info;
      try {
        info = await host.create(
          await launch({
            ...request,
            agent: past.agent,
            resume: { session: past.id, id: past.resumeId },
          }),
        );
      } catch (error) {
        resuming.delete(resume);
        throw error;
      }
      // The resumed session takes the earlier one's place.
      void Promise.resolve(close(past.id)).finally(() => resuming.delete(resume));
      return info;
    }),
  );
  router.handle(channels.terminalList, schemas.none, () => host.list());
  router.handle(channels.terminalServers, schemas.servers, async ({ workspaceId }) => {
    const running = host
      .list()
      .filter(
        (session) => session.workspaceId === workspaceId && session.status.kind === 'running',
      );
    const found = await Promise.all(
      running.map(async (session) => {
        // A terminal's shell leads a session of its own, which every job it starts stays in.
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
  router.handle(channels.terminalAttach, schemas.session, ({ id }, contents) => {
    const byId = attachmentsFor(contents);
    byId.get(id)?.detach();
    byId.set(id, new StreamingAttachment(id, contents, (sink) => requireSession(id).attach(sink)));
  });
  router.handle(channels.terminalDetach, schemas.session, ({ id }, contents) => {
    const byId = attachments.get(contents);
    byId?.get(id)?.detach();
    byId?.delete(id);
  });
  router.on(channels.terminalInput, schemas.input, ({ id, data, binary }) => {
    host.get(id)?.write(binary ? Buffer.from(data, 'latin1') : data);
  });
  router.handle(
    channels.terminalSendToAgent,
    schemas.sendToAgent,
    ({ id, text }): Promise<AgentDelivery> =>
      host.get(id)?.sendToAgent(text) ?? Promise.resolve({ sent: false, reason: 'missing' }),
  );
  // A follow-up goes in only on the agent's word that it waits for a prompt, and then through the
  // same check as every other message: the renderer cannot see an agent that left its shell.
  router.handle(channels.terminalFollowUp, schemas.followUp, ({ id, text, after }) =>
    attempt(async () => {
      const session = host.get(id);
      if (!session) throw new Error('The agent has ended, so nothing is sent.');
      const gate = followUpGate(session.info, after ?? undefined);
      if (gate.kind === 'held') throw new Error(gate.reason);
      const delivery = await session.sendToAgent(text);
      if (!delivery.sent) {
        throw new Error(
          delivery.reason === 'blocked'
            ? `Held while the agent waits on you (${delivery.need}).`
            : 'The agent has ended, so nothing is sent.',
        );
      }
      return gate.turn;
    }),
  );
  router.on(channels.terminalResize, schemas.resize, ({ id, size }) => {
    host.get(id)?.resize(size);
  });
  router.on(channels.terminalAck, schemas.ack, ({ id, chars }, contents) => {
    attachments.get(contents)?.get(id)?.ack(chars);
  });
  router.handle(channels.terminalKill, schemas.session, ({ id }) => {
    requireSession(id).kill();
  });
  router.handle(channels.terminalClose, schemas.session, async ({ id }, contents) => {
    const job = await host.get(id)?.foregroundJob();
    if (job !== undefined && !(await confirmEnding(contents, { kind: 'close-terminal', job }))) {
      return false;
    }
    void close(id);
    return true;
  });

  router.handle(channels.terminalRename, schemas.rename, ({ id, name }) => {
    host.rename(id, name);
  });

  let invalidation: NodeJS.Timeout | undefined;
  host.onChange(() => {
    invalidation ??= setTimeout(() => {
      invalidation = undefined;
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.webContents.isDestroyed()) window.webContents.send(channels.terminalChanged);
      }
    }, invalidationDelayMs);
  });
  return { close };
}

/** Forwards one session's output to one web contents, coalescing data chunks. */
class StreamingAttachment {
  readonly #id: TerminalSessionId;
  readonly #contents: WebContents;
  readonly #attachment: TerminalAttachment;
  #buffer: string[] = [];
  #flushScheduled = false;
  #detached = false;

  constructor(
    id: TerminalSessionId,
    contents: WebContents,
    attach: (sink: TerminalSink) => TerminalAttachment,
  ) {
    this.#id = id;
    this.#contents = contents;
    this.#attachment = attach({
      reset: (snapshot) => {
        this.#flush();
        this.#send({ sessionId: id, kind: 'reset', snapshot });
      },
      data: (chunk) => {
        this.#buffer.push(chunk);
        if (this.#flushScheduled) return;
        this.#flushScheduled = true;
        setImmediate(() => {
          this.#flush();
        });
      },
      exit: (exit) => {
        this.#flush();
        this.#send({ sessionId: id, kind: 'exit', exit });
      },
    });
  }

  ack(chars: number): void {
    this.#attachment.ack(chars);
  }

  detach(): void {
    this.#detached = true;
    this.#buffer = [];
    this.#attachment.detach();
  }

  #flush(): void {
    this.#flushScheduled = false;
    if (this.#buffer.length === 0) return;
    const data = this.#buffer.join('');
    this.#buffer = [];
    this.#send({ sessionId: this.#id, kind: 'data', data });
  }

  #send(event: TerminalEvent): void {
    if (this.#detached || this.#contents.isDestroyed()) return;
    this.#contents.send(channels.terminalEvent, event);
  }
}
