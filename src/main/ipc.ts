import {
  BrowserWindow,
  ipcMain,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type WebContents,
} from 'electron';
import type { z } from 'zod';
import { WorkspaceError } from '../core/workspace/errors';
import type { CommandResult, Invoke, Push, Send } from '@shared/ipc';
import { originOf } from '@shared/origin';

/** Answers only the application renderer's main frame, and parses every payload first. */
export class IpcRouter {
  readonly #trustedOrigin: string;
  readonly #pending = new Map<symbol, string>();
  #suspended = false;

  constructor(trustedOrigin: string) {
    this.#trustedOrigin = trustedOrigin;
  }

  hasPendingWork(except: Invoke<[], void>): boolean {
    return [...this.#pending.values()].some((channel) => channel !== except.channel);
  }

  suspend(): () => void {
    this.#suspended = true;
    return () => {
      this.#suspended = false;
    };
  }

  handle<Args extends unknown[], Result, Schema extends z.ZodType<Args>>(
    { channel }: Invoke<Args, Result>,
    schema: Schema,
    handler: (
      args: z.output<Schema>,
      sender: WebContents,
    ) => NoInfer<Result> | Promise<NoInfer<Result>>,
  ): void {
    ipcMain.handle(channel, async (event, raw: unknown) => {
      if (!this.#isTrusted(event)) throw new Error(`Untrusted sender on ${channel}`);
      if (this.#suspended) throw new Error('Disnodo is restarting.');
      const result = handler(schema.parse(raw), event.sender);
      if (!(result instanceof Promise)) return result;
      const request = Symbol();
      this.#pending.set(request, channel);
      try {
        return await result;
      } finally {
        this.#pending.delete(request);
      }
    });
  }

  on<Args extends unknown[], Schema extends z.ZodType<Args>>(
    { channel }: Send<Args>,
    schema: Schema,
    handler: (args: z.output<Schema>, sender: WebContents) => void,
  ): void {
    ipcMain.on(channel, (event, raw: unknown) => {
      if (this.#suspended) return;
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

type Payload<T> = [T] extends [undefined] ? [] : [T];

export function send<T>(
  contents: WebContents,
  route: Push<T>,
  ...payload: Payload<NoInfer<T>>
): void {
  if (!contents.isDestroyed()) contents.send(route.channel, ...payload);
}

export function broadcast<T>(route: Push<T>, ...payload: Payload<NoInfer<T>>): void {
  for (const window of BrowserWindow.getAllWindows()) send(window.webContents, route, ...payload);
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
