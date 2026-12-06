import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent, type WebContents } from 'electron';
import type { z } from 'zod';
import { WorkspaceError } from '../core/workspace/errors';
import type { CommandResult } from '@shared/ipc';
import { originOf } from '@shared/origin';

/**
 * Registers IPC handlers that only answer the application renderer's main
 * frame and parse every payload before it reaches a handler.
 */
export class IpcRouter {
  readonly #trustedOrigin: string;

  constructor(trustedOrigin: string) {
    this.#trustedOrigin = trustedOrigin;
  }

  /** Request/response channel. Untrusted senders and invalid payloads reject. */
  handle<Schema extends z.ZodType>(
    channel: string,
    schema: Schema,
    handler: (payload: z.output<Schema>, sender: WebContents) => unknown,
  ): void {
    ipcMain.handle(channel, (event, raw: unknown) => {
      if (!this.#isTrusted(event)) throw new Error(`Untrusted sender on ${channel}`);
      return handler(schema.parse(raw), event.sender);
    });
  }

  /** Fire-and-forget channel. Untrusted senders and invalid payloads are dropped and logged. */
  on<Schema extends z.ZodType>(
    channel: string,
    schema: Schema,
    handler: (payload: z.output<Schema>, sender: WebContents) => void,
  ): void {
    ipcMain.on(channel, (event, raw: unknown) => {
      if (!this.#isTrusted(event)) {
        console.warn(`[ipc] dropped message from untrusted sender on ${channel}`);
        return;
      }
      const parsed = schema.safeParse(raw);
      if (!parsed.success) {
        console.warn(`[ipc] dropped invalid payload on ${channel}: ${parsed.error.message}`);
        return;
      }
      handler(parsed.data, event.sender);
    });
  }

  #isTrusted(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
    const frame = event.senderFrame;
    return (
      frame !== null &&
      frame === event.sender.mainFrame &&
      originOf(frame.url) === this.#trustedOrigin
    );
  }
}

/** Runs a command, turning a failure into a message for the user. */
export async function attempt<T>(action: () => T | Promise<T>): Promise<CommandResult<T>> {
  try {
    return { ok: true, value: await action() };
  } catch (error) {
    if (!(error instanceof WorkspaceError)) console.error('[command]', error);
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
