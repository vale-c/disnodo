import { randomBytes } from 'node:crypto';
import { createConnection, type Socket } from 'node:net';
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
  keyLength,
  lineReader,
  proof,
  proofMatches,
  protocolVersion,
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
 * The app's authenticated connection to the persistent runtime. Both sides prove the key before
 * anything else, so the app never feeds a terminal to, or reads one from, an impostor.
 */
export class RuntimeConnection {
  readonly #socket: Socket;
  readonly #pending = new Map<number, Pending>();
  readonly #sessions = new Map<TerminalSessionId, RemoteSession>();
  readonly #sinks = new Map<number, TerminalSink>();
  readonly #lostListeners = new Set<(reason: string) => void>();
  #seq = 0;
  #attachment = 0;
  #lost: string | undefined;
  #lostNotified = false;
  readonly runtime: RuntimeIdentity;
  /** What the runtime held when the app connected. */
  readonly initialSessions: readonly TerminalSessionInfo[];

  private constructor(
    socket: Socket,
    runtime: RuntimeIdentity,
    sessions: readonly TerminalSessionInfo[],
  ) {
    this.#socket = socket;
    this.runtime = runtime;
    this.initialSessions = sessions;
  }

  /** Connects and authenticates, or rejects: `RuntimeAuthError` when the key is not the runtime's. */
  static async connect(options: ConnectOptions): Promise<RuntimeConnection> {
    const socket = await new Promise<Socket>((resolve, reject) => {
      const connection = createConnection(options.socket);
      connection.once('connect', () => {
        connection.off('error', reject);
        resolve(connection);
      });
      connection.once('error', reject);
    });
    const nonce = randomBytes(32).toString('hex');
    const messages: RuntimeMessage[] = [];
    let wake: (() => void) | undefined;
    let closed = false;
    const reader = lineReader(
      (line) => {
        messages.push(JSON.parse(line) as RuntimeMessage);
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
      send({ t: 'hello', protocol: protocolVersion, nonce });
      const challenge = await next();
      if (challenge.t !== 'challenge') throw new Error('The runtime skipped its challenge.');
      const expected = proof(options.key, 'runtime', challenge.nonce, nonce);
      if (!challenge.proofs.some((given) => proofMatches(expected, given))) {
        throw new RuntimeAuthError('The runtime could not prove it holds the key.');
      }
      send({ t: 'auth', proof: proof(options.key, 'app', nonce, challenge.nonce) });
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
          handle(JSON.parse(line) as RuntimeMessage);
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
  ): Promise<unknown> {
    if (this.#lost !== undefined) return Promise.reject(new Error(this.#lost));
    const seq = this.#seq++;
    return new Promise((resolve, reject) => {
      this.#pending.set(seq, { resolve, reject });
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
    const info = (await this.call({
      op: 'create',
      id,
      spec: specForWire(spec),
      size,
    })) as TerminalSessionInfo;
    const session = new RemoteSession(this, info, onChange);
    this.#sessions.set(id, session);
    return session;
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

  /** Sessions the runtime holds for this app, running or exited and not yet closed. */
  get sessionCount(): number {
    return this.#sessions.size;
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
    await closed;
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
      await this.#connection.call({ op: 'end', id: this.#info.id, graceMs }).catch(() => undefined);
    }
    this.#resolveEnded();
  }

  dispose(): void {
    if (!this.#connection.lost) this.#connection.send({ op: 'dispose', id: this.#info.id });
    else this.#resolveEnded();
  }
}
