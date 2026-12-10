import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { createConnection, type Socket } from 'node:net';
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
import { exists } from '../process/inspect';
import type { SessionSpawner } from '../terminal/terminal-host';
import type {
  HostedSession,
  LaunchSpec,
  TerminalAttachment,
  TerminalSink,
} from '../terminal/terminal-session';
import {
  lineReader,
  protocolVersion,
  type Call,
  type CallRequest,
  type ResultOf,
  type RuntimeIdentity,
  type RuntimeMessage,
  type ServiceInfo,
} from './protocol';

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

/** A runtime that is alive but stuck must not hold a quit, or a new terminal, forever. */
const callTimeoutMs = 10_000;

/** The app's connection to the persistent runtime. */
export class RuntimeConnection {
  readonly #socket: Socket;
  readonly #pending = new Map<number, Pending>();
  readonly #sessions = new Map<TerminalSessionId, RemoteSession>();
  readonly #sinks = new Map<number, TerminalSink>();
  readonly #services = new Map<string, RemoteService>();
  /** Registered at once, so output and an exit that arrive before adoption are kept. */
  #unadopted: readonly AdoptedService[];
  readonly #lostListeners = new Set<(reason: string) => void>();
  #seq = 0;
  #sessionsAdopted = false;
  #attachment = 0;
  /** Counted as held so an idle upgrade does not cut a starting session off. */
  #creating = 0;
  #lost: string | undefined;
  #lostNotified = false;
  readonly runtime: RuntimeIdentity;
  readonly initialSessions: readonly TerminalSessionInfo[];

  private constructor(socket: Socket, ready: Extract<RuntimeMessage, { t: 'ready' }>) {
    this.#socket = socket;
    this.runtime = ready.runtime;
    this.initialSessions = ready.sessions;
    this.#unadopted = ready.services.map((info) => ({
      workspaceId: info.workspaceId,
      service: this.#service(info),
    }));
    socket.once('close', () => {
      this.#lose(this.#lost ?? 'The session runtime stopped.');
    });
  }

  static connect(path: string, timeoutMs = 5_000): Promise<RuntimeConnection> {
    return new Promise((resolve, reject) => {
      const socket = createConnection(path);
      let connection: RuntimeConnection | undefined;
      const fail = (error: Error) => {
        clearTimeout(timer);
        socket.destroy();
        reject(error);
      };
      const timer = setTimeout(() => {
        fail(new Error('The runtime did not answer in time.'));
      }, timeoutMs);
      socket.on(
        'data',
        lineReader(
          (line) => {
            const message = parseMessage(line);
            if (!message) {
              socket.destroy();
              return;
            }
            if (connection) {
              connection.#receive(message);
              return;
            }
            if (message.t !== 'ready') {
              fail(
                new Error(
                  message.t === 'refused'
                    ? `The runtime refused the connection: ${message.reason}`
                    : 'The runtime did not become ready.',
                ),
              );
              return;
            }
            clearTimeout(timer);
            connection = new RuntimeConnection(socket, message);
            resolve(connection);
          },
          () => {
            socket.destroy();
          },
        ),
      );
      socket.on('error', (error) => {
        if (!connection) fail(error);
      });
      socket.once('close', () => {
        if (!connection) fail(new Error('The runtime closed the connection.'));
      });
      socket.write(`${JSON.stringify({ t: 'hello', protocol: protocolVersion })}\n`);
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
    request: CallRequest<Op>,
    timeoutMs = callTimeoutMs,
  ): Promise<ResultOf<Op>> {
    if (this.#lost !== undefined) return Promise.reject(new Error(this.#lost));
    const seq = this.#seq++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        // After an app stall timers run before the socket is read: the answer may be waiting.
        setImmediate(() => {
          if (!this.#pending.has(seq)) return;
          this.#socket.destroy();
          this.#lose('The session runtime stopped answering.');
        });
      }, timeoutMs);
      this.#pending.set(seq, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value as ResultOf<Op>);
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
  send<Op extends Call['op']>(request: CallRequest<Op>): void {
    this.call(request).catch((error: unknown) => {
      if (this.#lost === undefined) console.error('[runtime]', request.op, 'failed:', error);
    });
  }

  readonly spawner: SessionSpawner = async (id, spec, size, onChange) => {
    this.#creating += 1;
    try {
      const info = await this.call({ op: 'create', id, spec: specForWire(spec), size });
      const session = new RemoteSession(this, info, onChange);
      this.#sessions.set(id, session);
      return session;
    } finally {
      this.#creating -= 1;
    }
  };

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

  async startService(workspaceId: WorkspaceId, spec: OwnedProcessSpec): Promise<ServiceProcess> {
    this.#creating += 1;
    try {
      const info = await this.call({
        op: 'serviceStart',
        id: randomUUID(),
        spec: { workspaceId, command: spec.command, cwd: spec.cwd, env: { ...spec.env } },
      });
      return this.#service(info);
    } finally {
      this.#creating -= 1;
    }
  }

  /** Each handed out once. */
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

  onLost(listener: (reason: string) => void): () => void {
    this.#lostListeners.add(listener);
    return () => this.#lostListeners.delete(listener);
  }

  /** Sessions and services the runtime holds for this app, or is starting. None: it can be replaced. */
  get held(): number {
    const unadopted = this.#sessionsAdopted ? 0 : this.initialSessions.length;
    return this.#sessions.size + unadopted + this.#services.size + this.#creating;
  }

  get lost(): boolean {
    return this.#lost !== undefined;
  }

  async shutdown(): Promise<void> {
    if (this.#lost !== undefined) return;
    const closed = new Promise<void>((resolve) =>
      this.#socket.once('close', () => {
        resolve();
      }),
    );
    await this.call({ op: 'shutdown' }).catch(() => undefined);
    // It ends every session first, each given two seconds.
    const timer = setTimeout(() => this.#socket.destroy(), 10_000);
    await closed;
    clearTimeout(timer);
  }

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

/** No undefined fields: the wire schema has none. */
function specForWire(spec: LaunchSpec): Extract<Call, { op: 'create' }>['spec'] {
  return Object.fromEntries(
    Object.entries({ ...spec, args: [...spec.args], env: { ...spec.env } }).filter(
      ([, value]) => value !== undefined,
    ),
  ) as Extract<Call, { op: 'create' }>['spec'];
}

/** Undefined when the line is not a message: the stream is then dropped. */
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

/** A session the runtime holds, as the app sees it. */
class RemoteSession implements HostedSession {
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

  gone(): void {
    this.#resolveEnded();
  }

  /** The runtime is gone and the kernel hung up the terminal: shown as ended, never dropped. */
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
    return job ?? undefined;
  }

  async screenText(count: number): Promise<string> {
    if (this.#connection.lost) return '';
    return this.#connection.call({ op: 'screenText', id: this.#info.id, count });
  }

  async agentRunning(): Promise<boolean> {
    if (this.#connection.lost) return false;
    return this.#connection.call({ op: 'agentRunning', id: this.#info.id });
  }

  async sendToAgent(text: string): Promise<AgentDelivery> {
    if (this.#connection.lost) return { sent: false, reason: 'ended' };
    return this.#connection.call({ op: 'sendToAgent', id: this.#info.id, text });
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

interface AdoptedService {
  readonly workspaceId: WorkspaceId;
  readonly service: ServiceProcess;
}

/** What the runtime may take past a service's grace period: SIGKILL, then a wait. */
const killAllowanceMs = 2_000;
/** How long a service's group may outlive a dead runtime: its lifeline sends SIGTERM, then SIGKILL 5 s later. */
const lifelineMs = 7_000;
const serviceOutputLimit = 256 * 1024;

/** A service whose process group belongs to the runtime: only the runtime signals it. */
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

  /** Without the runtime it counts as stopped only once its group is gone (the lifeline, within `lifelineMs`). */
  async stop({ graceMs = 5_000 }: { graceMs?: number } = {}): Promise<StopResult> {
    if (this.#connection.lost) {
      const deadline = Date.now() + lifelineMs;
      while (exists(-this.group)) {
        if (Date.now() >= deadline) {
          throw new Error(
            'The session runtime that runs this service cannot be reached. Quit and stop all sessions ends it.',
          );
        }
        await delay(100);
      }
      return { escalated: false };
    }
    const result = await this.#connection.call(
      { op: 'serviceStop', id: this.#id, graceMs },
      graceMs + killAllowanceMs + callTimeoutMs,
    );
    this.#forget();
    return result;
  }

  received(text: string): void {
    this.#output = (this.#output + text).slice(-serviceOutputLimit);
    for (const listener of this.#listeners) listener(text);
  }

  ended(exit: ProcessExit): void {
    if (this.#exit) return;
    this.#exit = exit;
    this.#resolveExited(exit);
  }

  /** The runtime is gone; its lifeline ends the group. Shown as ended. */
  lost(): void {
    this.ended({ code: null, signal: 'SIGHUP' });
  }
}
