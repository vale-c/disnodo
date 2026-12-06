import { BrowserWindow, dialog, type MessageBoxOptions, type WebContents } from 'electron';
import { z } from 'zod';
import type { TerminalHost } from '../core/terminal/terminal-host';
import type { TerminalAttachment, TerminalSink } from '../core/terminal/terminal-session';
import { channels } from '@shared/ipc';
import type { TerminalEvent, TerminalSessionId } from '@shared/terminal';
import type { IpcRouter } from './ipc';

const sessionId = z.uuid().transform((id) => id as TerminalSessionId);
const size = z.object({ cols: z.number().int().positive(), rows: z.number().int().positive() });
/** Large pastes arrive as one message; anything beyond this is not keyboard input. */
const maxInputLength = 8 * 1024 * 1024;

const sessionRequest = z.object({ id: sessionId });
const schemas = {
  create: z.object({ size }),
  session: sessionRequest,
  input: z.object({
    id: sessionId,
    data: z.string().max(maxInputLength),
    /** One character per byte, e.g. legacy mouse reports, rather than text. */
    binary: z.boolean(),
  }),
  resize: z.object({ id: sessionId, size }),
  ack: z.object({ id: sessionId, chars: z.number().int().nonnegative() }),
  none: z.undefined(),
};

/** Coalesces bursts of session-list changes into one invalidation. */
const invalidationDelayMs = 50;

/**
 * Connects renderer windows to the terminal host. Output streams on its own
 * channel, batched per event-loop turn; each web contents holds at most one
 * attachment per session and loses them all when its page reloads or closes.
 */
export function registerTerminalBridge(
  router: IpcRouter,
  host: TerminalHost,
  resolveCwd: () => string,
): void {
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

  router.handle(channels.terminalCreate, schemas.create, ({ size }) =>
    host.create({ cwd: resolveCwd(), size }),
  );
  router.handle(channels.terminalList, schemas.none, () => host.list());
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
    const job = host.get(id)?.foregroundJob;
    if (job !== undefined && !(await confirmEndingJob(contents, job))) return false;
    for (const byId of attachments.values()) {
      byId.get(id)?.detach();
      byId.delete(id);
    }
    host.close(id);
    return true;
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

/** Closing a terminal ends whatever runs in it, so a running job needs consent. */
async function confirmEndingJob(contents: WebContents, job: string): Promise<boolean> {
  const options: MessageBoxOptions = {
    type: 'warning',
    message: `Close the terminal running ${job}?`,
    detail: `${job} will be ended, along with any unsaved work in it.`,
    buttons: ['Close terminal', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  };
  const window = BrowserWindow.fromWebContents(contents);
  const { response } = await (window
    ? dialog.showMessageBox(window, options)
    : dialog.showMessageBox(options));
  return response === 0;
}
