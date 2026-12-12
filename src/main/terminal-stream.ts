import type { WebContents } from 'electron';
import type { TerminalAttachment, TerminalSink } from '../core/terminal/terminal-session';
import { ipc } from '@shared/ipc';
import type { TerminalEvent, TerminalSessionId } from '@shared/terminal';
import { send } from './ipc';

export class StreamingAttachment {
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
    if (!this.#detached) send(this.#contents, ipc.terminal.onEvent, event);
  }
}
