import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { connect as connectTls, type TLSSocket } from 'node:tls';
import type {
  AgentDelivery,
  TerminalSessionId,
  TerminalSessionInfo,
  TerminalSize,
} from '@shared/terminal';
import type { WorkspaceId } from '@shared/workspace';
import type {
  OwnedProcessSpec,
  ProcessExit,
  ServiceProcess,
  StopResult,
} from '../process/owned-process';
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
  type ServiceInfo,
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
  readonly #services = new Map<string, RemoteService>();
  /**
   * Services the runtime ran when the app connected, until they are adopted. Registered at once,
   * so output and an exit that arrive before adoption are kept.
   */
  #unadopted: readonly AdoptedService[];
  readonly #lostListeners = new Set<(reason: string) => void>();
  #seq = 0;
  /** Whether the host took in the sessions the runtime held when the app connected. */
  #sessionsAdopted = false;
  #attachment = 0;
  /** Sessions being started, counted as held so an idle upgrade does not cut one off. */
  #creating = 0;
  #lost: string | undefined;
  #lostNotified = false;
  readonly runtime: RuntimeIdentity;
  /** What the runtime held when the app connected. */
  readonly initialSessions: readonly TerminalSessionInfo[];
  /** Whether the runtime runs recipe services; one built before it could does not. */
  readonly runsServices: boolean;

  private constructor(
    socket: TLSSocket,
    runtime: RuntimeIdentity,
    sessions: readonly TerminalSessionInfo[],
    services: readonly ServiceInfo[] | undefined,
  ) {
    this.#socket = socket;
    this.runtime = runtime;
    this.initialSessions = sessions;
    this.runsServices = services !== undefined;
    this.#unadopted = (services ?? []).map((info) => ({
      workspaceId: info.workspaceId,
      service: this.#service(info),
    }));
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
    // One reader for the whole connection: a message split across chunks is never cut in two
    // where the handshake ends.
    let deliver = (message: RuntimeMessage) => {
      messages.push(message);
      wake?.();
    };
    const reader = lineReader(
      (line) => {
        const message = parseMessage(line);
        if (message) deliver(message);
        else {
          socket.destroy();
          wake?.();
        }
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
      const connection = new RuntimeConnection(
        socket,
        ready.runtime,
        ready.sessions,
        ready.services,
      );
      deliver = connection.#listen(messages);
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

  /** Takes the messages that arrived with `ready`, and returns what takes each one after. */
  #listen(early: RuntimeMessage[]): (message: RuntimeMessage) => void {
    const handle = (message: RuntimeMessage) => {
      this.#receive(message);
    };
    for (const message of early.splice(0)) handle(message);
    this.#socket.once('close', () => {
      this.#lose(this.#lost ?? 'The session runtime stopped.');
    });
    return handle;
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
      case 'serviceOutput':
        this.#services.get(message.id)?.received(message.text);
        return;
      case 'serviceExit':
        this.#services.get(message.id)?.ended(message.exit);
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
    this.#sessionsAdopted = true;
    return this.initialSessions.map((info) => {
      const session = new RemoteSession(this, info, () => {
        changed(info.id);
      });
      this.#sessions.set(info.id, session);
      return session;
    });
  }

  /** Starts a recipe's service in the runtime, which keeps it running while the app is closed. */
  async startService(workspaceId: WorkspaceId, spec: OwnedProcessSpec): Promise<ServiceProcess> {
    this.#creating += 1;
    try {
      const info = (await this.call({
        op: 'serviceStart',
        id: randomUUID(),
        spec: { workspaceId, command: spec.command, cwd: spec.cwd, env: { ...spec.env } },
      })) as ServiceInfo;
      return this.#service(info);
    } finally {
      this.#creating -= 1;
    }
  }

  /** The services the runtime ran when the app connected, each handed out once. */
  adoptServices(): readonly AdoptedService[] {
    const services = this.#unadopted;
    this.#unadopted = [];
    return services;
  }

  #service(info: ServiceInfo): RemoteService {
    const service = new RemoteService(this, info, () => this.#services.delete(info.id));
    this.#services.set(info.id, service);
    return service;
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

  /**
   * Sessions and services the runtime holds for this app, running, exited and not yet closed, or
   * starting. A runtime that holds none can be replaced.
   */
  get held(): number {
    const unadopted = this.#sessionsAdopted ? 0 : this.initialSessions.length;
    return this.#sessions.size + unadopted + this.#services.size + this.#creating;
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
    this.#services.clear();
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
    for (const service of this.#services.values()) service.lost();
    this.#services.clear();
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

export interface AdoptedService {
  readonly workspaceId: WorkspaceId;
  readonly service: ServiceProcess;
}

/** How long the runtime may take to stop a service past its grace period: SIGKILL, then a wait. */
const killAllowanceMs = 2_000;
/**
 * How long a service's group may outlive a runtime that died: its lifeline sends SIGTERM, then
 * SIGKILL five seconds later (`supervisorScript`).
 */
const lifelineMs = 7_000;
/** Bytes of a service's output kept, as the runtime keeps them. */
const serviceOutputLimit = 256 * 1024;

/**
 * A recipe's service the runtime runs, as the app sees it. Its process group belongs to the
 * runtime: it ends with the runtime, and only the runtime signals it.
 */
class RemoteService implements ServiceProcess {
  readonly persistent = true;
  readonly group: number;
  readonly exited: Promise<ProcessExit>;
  readonly #connection: RuntimeConnection;
  readonly #id: string;
  readonly #forget: () => void;
  readonly #listeners = new Set<(chunk: string) => void>();
  #output: string;
  #exit: ProcessExit | undefined;
  #resolveExited!: (exit: ProcessExit) => void;

  constructor(connection: RuntimeConnection, info: ServiceInfo, forget: () => void) {
    this.#connection = connection;
    this.#id = info.id;
    this.#forget = forget;
    this.group = info.group;
    this.#output = info.output;
    this.exited = new Promise((resolve) => {
      this.#resolveExited = resolve;
    });
    if (info.exit) this.ended(info.exit);
  }

  get exit(): ProcessExit | undefined {
    return this.#exit;
  }

  get output(): string {
    return this.#output;
  }

  onOutput(listener: (chunk: string) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /**
   * Stops the service's whole group in the runtime, which then forgets it. Without the runtime it
   * counts as stopped only once its group is gone, which the lifeline of a runtime that died sees
   * to within `lifelineMs`: the group is the runtime's to signal, and a stop that did not happen
   * is never reported as done.
   */
  async stop({ graceMs = 5_000 }: { graceMs?: number } = {}): Promise<StopResult> {
    if (this.#connection.lost) {
      const deadline = Date.now() + lifelineMs;
      while (groupAlive(this.group)) {
        if (Date.now() >= deadline) {
          throw new Error(
            'The session runtime that runs this service cannot be reached. Quit and stop all sessions ends it.',
          );
        }
        await delay(100);
      }
      return { escalated: false };
    }
    const result = (await this.#connection.call(
      { op: 'serviceStop', id: this.#id, graceMs },
      graceMs + killAllowanceMs + callTimeoutMs,
    )) as StopResult;
    this.#forget();
    return result;
  }

  /** For the connection: output the service wrote. */
  received(text: string): void {
    this.#output = (this.#output + text).slice(-serviceOutputLimit);
    for (const listener of this.#listeners) listener(text);
  }

  /** For the connection: the service's command exited. */
  ended(exit: ProcessExit): void {
    if (this.#exit) return;
    this.#exit = exit;
    this.#resolveExited(exit);
  }

  /**
   * The runtime is gone. Its lifeline then ends the service's group, as the kernel hangs up a
   * terminal whose holder exits. Shown as ended, the way a lost session is.
   */
  lost(): void {
    this.ended({ code: null, signal: 'SIGHUP' });
  }
}

/** Whether any process remains in the group: signal 0 checks without signalling. */
function groupAlive(group: number): boolean {
  try {
    process.kill(-group, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}
