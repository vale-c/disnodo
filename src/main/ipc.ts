import {
  BrowserWindow,
  ipcMain,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type WebContents,
} from 'electron';
import type { z } from 'zod';
import { WorkspaceError } from '../core/workspace/errors';
import type { CommandResult, RendererEvents } from '@shared/ipc';
import { originOf } from '@shared/origin';

/** Answers only the application renderer's main frame, and parses every payload first. */
export class IpcRouter {
  readonly #trustedOrigin: string;

  constructor(trustedOrigin: string) {
    this.#trustedOrigin = trustedOrigin;
  }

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

type Payload<Channel extends keyof RendererEvents> = RendererEvents[Channel] extends undefined
  ? []
  : [RendererEvents[Channel]];

export function send<Channel extends keyof RendererEvents>(
  contents: WebContents,
  channel: Channel,
  ...payload: Payload<Channel>
): void {
  if (!contents.isDestroyed()) contents.send(channel, ...payload);
}

export function broadcast<Channel extends keyof RendererEvents>(
  channel: Channel,
  ...payload: Payload<Channel>
): void {
  for (const window of BrowserWindow.getAllWindows()) send(window.webContents, channel, ...payload);
}

/** Runs `run` once, `ms` after the first call of a burst. */
export function coalesce(ms: number, run: () => void): () => void {
  let timer: NodeJS.Timeout | undefined;
  return () => {
    timer ??= setTimeout(() => {
      timer = undefined;
      run();
    }, ms);
  };
}

/** Turns a failure into a message for the user. */
export async function attempt<T>(action: () => T | Promise<T>): Promise<CommandResult<T>> {
  try {
    return { ok: true, value: await action() };
  } catch (error) {
    if (!(error instanceof WorkspaceError)) console.error('[command]', error);
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
