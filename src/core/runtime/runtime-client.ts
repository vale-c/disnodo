import { connect as connectTls, type TLSSocket } from 'node:tls';
import type {
  AgentDelivery,
  TerminalSessionId,
  TerminalSessionInfo,
  TerminalSize,
} from '@shared/terminal';
import type { SessionSpawner } from '../terminal/terminal-host';
import type {
  HostedSession,
  LaunchSpec,
  TerminalAttachment,
  TerminalSink,
} from '../terminal/terminal-session';
import {
  keyId,
  keyLength,
  lineReader,
  protocolVersion,
  tlsOptions,
  type Call,
  type RuntimeIdentity,
  type RuntimeMessage,
} from './protocol';

export class RuntimeAuthError extends Error {}

export interface ConnectOptions {
  readonly socket: string;
  readonly key: Buffer;
  /**
   * Stores the key the runtime hands over for the next connection. The runtime keeps accepting
   * the old one until this resolves, so a crash in between locks nobody out.
   */
  readonly storeKey: (key: Buffer) => Promise<void>;
  readonly timeoutMs?: number;
}

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

/**
 * How long a call may go unanswered before the runtime is taken for lost. A runtime that is alive
 * but stuck must not hold a quit, or a new terminal, forever.
 */
const callTimeoutMs = 10_000;

/**
 * The app's authenticated connection to the persistent runtime. Both sides prove the key before
 * anything else, so the app never feeds a terminal to, or reads one from, an impostor.
 */
export class RuntimeConnection {
  readonly #socket: TLSSocket;
  readonly #pending = new Map<number, Pending>();
  readonly #sessions = new Map<TerminalSessionId, RemoteSession>();
  readonly #sinks = new Map<number, TerminalSink>();
  readonly #lostListeners = new Set<(reason: string) => void>();
  #seq = 0;
  #attachment = 0;
  /** Sessions being started, counted as held so an idle upgrade does not cut one off. */
  #creating = 0;
  #lost: string | undefined;
  #lostNotified = false;
  readonly runtime: RuntimeIdentity;
  /** What the runtime held when the app connected. */
  readonly initialSessions: readonly TerminalSessionInfo[];

  private constructor(
    socket: TLSSocket,
    runtime: RuntimeIdentity,
    sessions: readonly TerminalSessionInfo[],
  ) {
    this.#socket = socket;
    this.runtime = runtime;
    this.initialSessions = sessions;
  }

  /** Connects and authenticates, or rejects: `RuntimeAuthError` when the key is not the runtime's. */
  static async connect(options: ConnectOptions): Promise<RuntimeConnection> {
    const socket = await new Promise<TLSSocket>((resolve, reject) => {
      let reached = false;
      const connection = connectTls({
        ...tlsOptions,
        path: options.socket,
        // There is no certificate: the pre-shared key authenticates the runtime.
        checkServerIdentity: () => undefined,
        pskCallback: () => ({ psk: options.key, identity: keyId(options.key) }),
      });
      connection.once('connect', () => {
        reached = true;
      });
      connection.once('secureConnect', () => {
        connection.off('error', fail);
        resolve(connection);
      });
      // Something listens and the handshake itself fails: it does not hold this key. A timeout
      // or a reset says only that it did not answer.
      const fail = (error: NodeJS.ErrnoException) => {
        connection.destroy();
        reject(
          reached && error.code?.startsWith('ERR_SSL_')
            ? new RuntimeAuthError(`The runtime does not accept this key: ${error.message}`)
            : error,
        );
      };
      connection.once('error', fail);
      const timer = setTimeout(() => {
        fail(new Error('The handshake timed out.'));
      }, options.timeoutMs ?? 5_000);
      timer.unref();
      connection.once('close', () => {
        clearTimeout(timer);
      });
      connection.once('secureConnect', () => {
        clearTimeout(timer);
      });
    });
    const messages: RuntimeMessage[] = [];
    let wake: (() => void) | undefined;
    let closed = false;
    const reader = lineReader(
      (line) => {
        const message = parseMessage(line);
        if (message) messages.push(message);
        else socket.destroy();
        wake?.();
      },
      () => {
        socket.destroy();
      },
    );
    socket.on('data', reader);
    socket.once('close', () => {
      closed = true;
      wake?.();
    });
    socket.on('error', () => undefined);
    const deadline = Date.now() + (options.timeoutMs ?? 5_000);
    const next = async (): Promise<RuntimeMessage> => {
      while (messages.length === 0) {
        if (closed) throw new Error('The runtime closed the connection.');
        const left = deadline - Date.now();
        if (left <= 0) throw new Error('The runtime did not answer in time.');
        await new Promise<void>((resolve) => {
          wake = resolve;
          setTimeout(resolve, left).unref();
        });
        wake = undefined;
      }
      const message = messages.shift();
      if (!message) throw new Error('The runtime closed the connection.');
      if (message.t === 'refused') {
        throw message.reason === 'not authorized'
          ? new RuntimeAuthError('The runtime does not accept this key.')
          : new Error(`The runtime refused the connection: ${message.reason}`);
      }
      return message;
    };
    const send = (message: object) => socket.write(`${JSON.stringify(message)}\n`);
    try {
      send({ t: 'hello', protocol: protocolVersion });
      const ready = await next();
      if (ready.t !== 'ready') throw new Error('The runtime did not become ready.');
      const nextKey = Buffer.from(ready.nextKey, 'hex');
      if (nextKey.length !== keyLength) throw new Error('The runtime sent a malformed key.');
      socket.off('data', reader);
      const connection = new RuntimeConnection(socket, ready.runtime, ready.sessions);
      connection.#listen(messages);
      try {
        await options.storeKey(nextKey);
        // Only now may the runtime forget the old key: the next run of the app holds the new one.
        void connection.call({ op: 'rotated' }).catch(() => undefined);
      } catch (error) {
        console.error('[runtime] storing the next key failed; the current one stays valid', error);
      }
      return connection;
    } catch (error) {
      socket.destroy();
      throw error;
    }
  }

  #listen(early: RuntimeMessage[]): void {
    const handle = (message: RuntimeMessage) => {
      this.#receive(message);
    };
    for (const message of early) handle(message);
    this.#socket.on(
      'data',
      lineReader(
        (line) => {
          const message = parseMessage(line);
          if (message) handle(message);
          else this.#socket.destroy();
        },
        () => {
          this.#socket.destroy();
        },
      ),
    );
    this.#socket.once('close', () => {
      this.#lose(this.#lost ?? 'The session runtime stopped.');
    });
  }

  #receive(message: RuntimeMessage): void {
    switch (message.t) {
      case 'result': {
        const pending = this.#pending.get(message.seq);
        this.#pending.delete(message.seq);
        if (message.ok) pending?.resolve(message.value);
        else pending?.reject(new Error(message.error));
        return;
      }
      case 'info':
        this.#sessions.get(message.info.id)?.update(message.info);
        return;
      case 'gone':
        this.#sessions.get(message.id)?.gone();
        this.#sessions.delete(message.id);
        return;
      case 'reset':
        this.#sinks.get(message.attachment)?.reset(message.snapshot);
        return;
      case 'data':
        this.#sinks.get(message.attachment)?.data(message.data);
        return;
      case 'exit':
        this.#sinks.get(message.attachment)?.exit(message.exit);
        return;
      case 'replaced':
        this.#lost = 'Another Disnodo window took over the session runtime.';
        return;
      default:
        return;
    }
  }

  call<Op extends Call['op']>(
    request: { op: Op } & Omit<Extract<Call, { op: Op }>, 't' | 'seq' | 'op'>,
    timeoutMs = callTimeoutMs,
  ): Promise<unknown> {
    if (this.#lost !== undefined) return Promise.reject(new Error(this.#lost));
    const seq = this.#seq++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        // After a stall of the app itself, timers run before the socket is read: the answer may
        // already be waiting. Only once what arrived has been read does silence count.
        setImmediate(() => {
          if (!this.#pending.has(seq)) return;
          this.#socket.destroy();
          this.#lose('The session runtime stopped answering.');
        });
      }, timeoutMs);
      this.#pending.set(seq, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      this.#socket.write(`${JSON.stringify({ ...request, t: 'call', seq })}\n`);
    });
  }

  /** Fire and forget: the outcome shows in the session's info or output. */
  send<Op extends Call['op']>(
    request: { op: Op } & Omit<Extract<Call, { op: Op }>, 't' | 'seq' | 'op'>,
  ): void {
    this.call(request).catch((error: unknown) => {
      if (this.#lost === undefined) console.error('[runtime]', request.op, 'failed:', error);
    });
  }

  /** Starts sessions in the runtime. */
  readonly spawner: SessionSpawner = async (id, spec, size, onChange) => {
    this.#creating += 1;
    try {
      const info = (await this.call({
        op: 'create',
        id,
        spec: specForWire(spec),
        size,
      })) as TerminalSessionInfo;
      const session = new RemoteSession(this, info, onChange);
      this.#sessions.set(id, session);
      return session;
    } finally {
      this.#creating -= 1;
    }
  };

  /** The sessions the runtime held when the app connected, for the host to adopt. */
  adopt(changed: (id: TerminalSessionId) => void): RemoteSession[] {
    return this.initialSessions.map((info) => {
      const session = new RemoteSession(this, info, () => {
        changed(info.id);
      });
      this.#sessions.set(info.id, session);
      return session;
    });
  }

  attach(id: TerminalSessionId, sink: TerminalSink): TerminalAttachment {
    const attachment = this.#attachment++;
    this.#sinks.set(attachment, sink);
    this.send({ op: 'attach', id, attachment });
    return {
      ack: (chars) => {
        this.send({ op: 'ack', attachment, chars });
      },
      detach: () => {
        if (!this.#sinks.delete(attachment)) return;
        this.send({ op: 'detach', attachment });
      },
    };
  }

  /** Called with a reason once the runtime can no longer be reached. */
  onLost(listener: (reason: string) => void): () => void {
    this.#lostListeners.add(listener);
    return () => this.#lostListeners.delete(listener);
  }

  /** Sessions the runtime holds for this app, running, exited and not yet closed, or starting. */
  get sessionCount(): number {
    return this.#sessions.size + this.#creating;
  }

  get lost(): boolean {
    return this.#lost !== undefined;
  }

  /** Ends every session in the runtime and waits for it to exit. */
  async shutdown(): Promise<void> {
    if (this.#lost !== undefined) return;
    const closed = new Promise<void>((resolve) =>
      this.#socket.once('close', () => {
        resolve();
      }),
    );
    await this.call({ op: 'shutdown' }).catch(() => undefined);
    // It hangs up every session first, each given two seconds.
    const timer = setTimeout(() => this.#socket.destroy(), 10_000);
    await closed;
    clearTimeout(timer);
  }

  /** Leaves the runtime and its sessions running. */
  close(): void {
    this.#lost ??= 'The app disconnected from the session runtime.';
    // Left running on purpose, so not shown as ended.
    this.#sessions.clear();
    this.#lostNotified = true;
    this.#socket.end();
  }

  #lose(reason: string): void {
    const first = !this.#lostNotified;
    this.#lostNotified = true;
    this.#lost ??= reason;
    for (const pending of this.#pending.values()) pending.reject(new Error(reason));
    this.#pending.clear();
    for (const sink of this.#sinks.values()) sink.exit({ exitCode: -1, signal: 1 });
    this.#sinks.clear();
    for (const session of this.#sessions.values()) session.lost();
    this.#sessions.clear();
    if (first) for (const listener of this.#lostListeners) listener(reason);
  }
}

/** A launch spec as the wire carries it: no undefined fields. */
function specForWire(spec: LaunchSpec): Extract<Call, { op: 'create' }>['spec'] {
  return Object.fromEntries(
    Object.entries({ ...spec, args: [...spec.args], env: { ...spec.env } }).filter(
      ([, value]) => value !== undefined,
    ),
  ) as Extract<Call, { op: 'create' }>['spec'];
}

/** A session the runtime holds, as the app sees it. */
/** A line from the runtime, or undefined when it is not a message: the stream is then dropped. */
function parseMessage(line: string): RuntimeMessage | undefined {
  try {
    const message: unknown = JSON.parse(line);
    return typeof message === 'object' && message !== null && 't' in message
      ? (message as RuntimeMessage)
      : undefined;
  } catch {
    return undefined;
  }
}

export class RemoteSession implements HostedSession {
  readonly persistent = true;
  readonly #connection: RuntimeConnection;
  readonly #onChange: () => void;
  #info: TerminalSessionInfo;
  readonly ended: Promise<void>;
  #resolveEnded!: () => void;

  constructor(connection: RuntimeConnection, info: TerminalSessionInfo, onChange: () => void) {
    this.#connection = connection;
    this.#info = { ...info, persistent: true };
    this.#onChange = onChange;
    this.ended = new Promise((resolve) => {
      this.#resolveEnded = resolve;
    });
    if (info.status.kind === 'exited') this.#resolveEnded();
  }

  get info(): TerminalSessionInfo {
    return this.#info;
  }

  update(info: TerminalSessionInfo): void {
    this.#info = { ...info, persistent: true };
    if (info.status.kind === 'exited') this.#resolveEnded();
    this.#onChange();
  }

  /** Disposed in the runtime, and its process has exited. */
  gone(): void {
    this.#resolveEnded();
  }

  /**
   * The runtime is gone, and with it the terminal: the kernel hangs up a terminal whose holder
   * exits. Shown as ended, never dropped without a word.
   */
  lost(): void {
    if (this.#info.status.kind === 'running') {
      this.#info = { ...this.#info, status: { kind: 'exited', exitCode: -1, signal: 1 } };
      this.#onChange();
    }
    this.#resolveEnded();
  }

  attach(sink: TerminalSink): TerminalAttachment {
    if (this.#connection.lost) {
      sink.reset('');
      sink.exit({ exitCode: -1, signal: 1 });
      return { ack: () => undefined, detach: () => undefined };
    }
    return this.#connection.attach(this.#info.id, sink);
  }

  write(data: string | Buffer): void {
    const binary = typeof data !== 'string';
    this.#connection.send({
      op: 'write',
      id: this.#info.id,
      data: binary ? data.toString('latin1') : data,
      binary,
    });
  }

  paste(text: string, submit: boolean): void {
    this.#connection.send({ op: 'paste', id: this.#info.id, text, submit });
  }

  resize(size: TerminalSize): void {
    this.#connection.send({ op: 'resize', id: this.#info.id, size });
  }

  kill(signal = 'SIGHUP'): void {
    this.#connection.send({ op: 'kill', id: this.#info.id, signal });
  }

  rename(name: string): void {
    this.#connection.send({ op: 'rename', id: this.#info.id, name });
  }

  setResumeId(resumeId: string): void {
    this.#info = { ...this.#info, resumeId };
    this.#connection.send({ op: 'setResumeId', id: this.#info.id, resumeId });
  }

  async foregroundJob(): Promise<string | undefined> {
    if (this.#connection.lost) return undefined;
    const job = await this.#connection.call({ op: 'foregroundJob', id: this.#info.id });
    return typeof job === 'string' ? job : undefined;
  }

  async screenText(count: number): Promise<string> {
    if (this.#connection.lost) return '';
    return String(await this.#connection.call({ op: 'screenText', id: this.#info.id, count }));
  }

  async agentRunning(): Promise<boolean> {
    if (this.#connection.lost) return false;
    return (await this.#connection.call({ op: 'agentRunning', id: this.#info.id })) === true;
  }

  async sendToAgent(text: string): Promise<AgentDelivery> {
    if (this.#connection.lost) return { sent: false, reason: 'ended' };
    return (await this.#connection.call({
      op: 'sendToAgent',
      id: this.#info.id,
      text,
    })) as AgentDelivery;
  }

  async end(graceMs: number): Promise<void> {
    if (!this.#connection.lost) {
      await this.#connection
        .call({ op: 'end', id: this.#info.id, graceMs }, graceMs + callTimeoutMs)
        .catch(() => undefined);
    }
    this.#resolveEnded();
  }

  dispose(): void {
    if (!this.#connection.lost) this.#connection.send({ op: 'dispose', id: this.#info.id });
    else this.#resolveEnded();
  }
}
