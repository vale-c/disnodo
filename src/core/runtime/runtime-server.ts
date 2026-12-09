import { randomBytes } from 'node:crypto';
import type { Socket } from 'node:net';
import {
  createServer as createTlsServer,
  type Server as TlsServer,
  type TLSSocket,
} from 'node:tls';
import type { TerminalSessionId } from '@shared/terminal';
import { OwnedProcess } from '../process/owned-process';
import { TerminalSession, type TerminalAttachment } from '../terminal/terminal-session';
import { claimEndpoint, removeIdentity, writeIdentity, type RuntimePaths } from './endpoint';
import {
  call,
  hello,
  keyId,
  keyLength,
  lineReader,
  maxHelloLength,
  maxLineLength,
  protocolVersion,
  tlsOptions,
  type Call,
  type RuntimeIdentity,
  type RuntimeMessage,
  type ServiceInfo,
} from './protocol';

/** Bytes of unread messages past which a service's live output is no longer sent to the app. */
const maxOutputBacklog = 4 * 1024 * 1024;

/** Told to the app where it missed a service's output. */
const skippedNotice = '\n[Disnodo skipped output it could not show in time]\n';
/** How much of a service's log goes with its exit when the app missed some of its output. */
const finalOutputBytes = 16 * 1024;

/** A recipe's service the runtime runs: its process group dies with the runtime. */
interface HostedService {
  readonly id: string;
  readonly workspaceId: ServiceInfo['workspaceId'];
  readonly owned: OwnedProcess;
}

export interface RuntimeServerOptions {
  readonly paths: RuntimePaths;
  /** The key the app that started this runtime holds. It never leaves this process's memory. */
  readonly key: Buffer;
  readonly build: string;
  /** How long the runtime waits with no sessions and no app before it exits. */
  readonly idleMs?: number;
  /** How long a connection may take to authenticate. */
  readonly handshakeMs?: number;
  readonly log?: (...args: unknown[]) => void;
  /** Called once the runtime has stopped and released its socket. */
  readonly onExit?: () => void;
}

/**
 * The persistent runtime: holds terminal sessions and recipe services while the app comes and
 * goes. One app controls it at a time, and only after both have proved they hold the same key. It
 * exits once it has no sessions, no running service and no app, or when the app asks it to stop
 * everything.
 */
export class RuntimeServer {
  readonly #options: RuntimeServerOptions;
  readonly #sessions = new Map<TerminalSessionId, TerminalSession>();
  /**
   * Running, or exited and kept until the app takes in how they ended: the runtime stays for that
   * even with no app, so a service that ended while Disnodo was closed is never lost without a word.
   */
  readonly #services = new Map<string, HostedService>();
  /** Keys that authenticate: the current one, and the next while the app stores it. */
  #keys: Buffer[];
  #controller: Controller | undefined;
  #release: (() => void) | undefined;
  #idleTimer: NodeJS.Timeout | undefined;
  #stopping = false;
  /** Completes TLS on each accepted connection; it does not listen itself. */
  readonly #tls: TlsServer;
  /** The key each connection's handshake proved. */
  readonly #proven = new WeakMap<TLSSocket, Buffer>();
  readonly identity: RuntimeIdentity;

  constructor(options: RuntimeServerOptions) {
    if (options.key.length !== keyLength) throw new Error('The runtime key has the wrong length.');
    this.#options = options;
    // A copy: the caller wipes its own.
    this.#keys = [Buffer.from(options.key)];
    this.identity = {
      pid: process.pid,
      protocol: protocolVersion,
      build: options.build,
      startedAt: Date.now(),
    };
    this.#tls = createTlsServer({
      ...tlsOptions,
      handshakeTimeout: options.handshakeMs ?? 5_000,
      pskCallback: (socket, identity) => {
        const key = this.#keys.find((candidate) => keyId(candidate) === identity);
        if (!key) return null;
        this.#proven.set(socket, key);
        return key;
      },
    });
    this.#tls.on('secureConnection', (socket) => {
      this.#serve(socket);
    });
    this.#tls.on('tlsClientError', (error, socket) => {
      this.#log('refused a connection:', error.message);
      socket.destroy();
    });
  }

  /** Listens, or resolves false when another runtime already serves this socket. */
  async start(): Promise<boolean> {
    const claimed = await claimEndpoint(this.#options.paths.socket, (socket) => {
      this.#accept(socket);
    });
    if (claimed === 'taken') return false;
    this.#release = claimed.release;
    writeIdentity(this.#options.paths.identity, this.identity);
    this.#log('listening', this.#options.paths.socket, 'build', this.#options.build);
    this.#checkIdle();
    return true;
  }

  /** Ends every session, then exits. */
  async stop(graceMs = 2_000): Promise<void> {
    if (this.#stopping) return;
    this.#stopping = true;
    this.#log('stopping', this.#sessions.size, 'sessions and', this.#services.size, 'services');
    clearTimeout(this.#idleTimer);
    const sessions = [...this.#sessions.values()];
    const services = [...this.#services.values()];
    this.#sessions.clear();
    this.#services.clear();
    await Promise.all([
      ...sessions.map((session) => session.end(graceMs)),
      ...services.map(({ owned }) => owned.stop({ graceMs }).catch(() => undefined)),
    ]);
    this.#exit();
  }

  #exit(): void {
    this.#release?.();
    removeIdentity(this.#options.paths.identity);
    this.#controller?.close();
    this.#options.onExit?.();
  }

  #checkIdle(): void {
    clearTimeout(this.#idleTimer);
    if (this.#stopping || this.#sessions.size > 0 || this.#controller) return;
    this.#idleTimer = setTimeout(() => {
      // A service that runs, or that ended and whose outcome the app has not taken in, holds it.
      if (this.#services.size > 0) {
        this.#checkIdle();
        return;
      }
      this.#log('idle: no sessions, no services and no app');
      void this.stop();
    }, this.#options.idleMs ?? 30_000);
  }

  #isStopping(): boolean {
    return this.#stopping;
  }

  #accept(raw: Socket): void {
    if (this.#stopping) {
      raw.destroy();
      return;
    }
    raw.on('error', () => undefined);
    this.#tls.emit('connection', raw);
  }

  /** A connection whose TLS handshake proved one of the keys. */
  #serve(socket: TLSSocket): void {
    const proven = this.#proven.get(socket);
    let state: 'hello' | 'ready' = 'hello';
    let controller: Controller | undefined;
    const send = (message: RuntimeMessage) => {
      if (!socket.destroyed) socket.write(`${JSON.stringify(message)}\n`);
    };
    const refuse = (reason: string) => {
      send({ t: 'refused', reason });
      socket.end();
      socket.destroy();
    };
    const timer = setTimeout(() => {
      if (state !== 'ready') {
        this.#log('dropped a connection that did not authenticate in time');
        socket.destroy();
      }
    }, this.#options.handshakeMs ?? 5_000);
    socket.on(
      'data',
      lineReader(
        (line) => {
          let message: unknown;
          try {
            message = JSON.parse(line);
          } catch {
            refuse('malformed message');
            return;
          }
          if (state === 'ready') {
            controller?.receive(message);
            return;
          }
          const parsed = hello.safeParse(message);
          // A key revoked since this connection's handshake proves nothing any more.
          if (!parsed.success || !proven || !this.#keys.includes(proven)) {
            refuse('expected hello');
            return;
          }
          if (parsed.data.protocol !== protocolVersion) {
            refuse('protocol mismatch');
            return;
          }
          if (this.#stopping) {
            refuse('stopping');
            return;
          }
          clearTimeout(timer);
          state = 'ready';
          // The key the app proved is the one it holds; a pending one it never stored is dropped.
          const nextKey = randomBytes(keyLength);
          this.#keys = [proven, nextKey];
          controller = this.#takeControl(socket, send, nextKey);
          send({
            t: 'ready',
            runtime: this.identity,
            sessions: [...this.#sessions.values()].map((session) => session.info),
            services: [...this.#services.values()].map(serviceInfo),
            nextKey: nextKey.toString('hex'),
          });
        },
        () => {
          refuse('message too long');
        },
        () => (state === 'ready' ? maxLineLength : maxHelloLength),
      ),
    );
    socket.on('error', () => undefined);
    socket.on('close', () => {
      clearTimeout(timer);
      if (controller && this.#controller === controller) {
        controller.detachAll();
        this.#controller = undefined;
        this.#log('app disconnected;', this.#sessions.size, 'sessions keep running');
        this.#checkIdle();
      }
    });
  }

  #takeControl(
    socket: Socket,
    send: (message: RuntimeMessage) => void,
    nextKey: Buffer,
  ): Controller {
    const previous = this.#controller;
    const controller = new Controller(this, socket, send, () => {
      this.#keys = [nextKey];
    });
    this.#controller = controller;
    clearTimeout(this.#idleTimer);
    if (previous) {
      previous.detachAll();
      previous.send({ t: 'replaced' });
      previous.close();
    }
    this.#log('app connected;', this.#sessions.size, 'sessions,', this.#services.size, 'services');
    return controller;
  }

  /** For the controller. */
  session(id: TerminalSessionId): TerminalSession {
    const session = this.#sessions.get(id);
    if (!session) throw new Error(`Unknown session ${id}`);
    return session;
  }

  createSession(request: Extract<Call, { op: 'create' }>): TerminalSession {
    if (this.#stopping) throw new Error('The runtime is stopping.');
    if (this.#sessions.has(request.id)) throw new Error(`Session ${request.id} exists`);
    const session = new TerminalSession(request.id, request.spec, request.size, () => {
      this.#controller?.send({ t: 'info', info: session.info });
    });
    this.#sessions.set(request.id, session);
    return session;
  }

  /** Forgets the session and tells the app once its process has exited. */
  removeSession(
    id: TerminalSessionId,
    end: (session: TerminalSession) => Promise<void>,
  ): Promise<void> {
    const session = this.#sessions.get(id);
    if (!session) return Promise.resolve();
    this.#sessions.delete(id);
    return end(session).then(() => {
      this.#controller?.send({ t: 'gone', id });
      this.#checkIdle();
    });
  }

  async startService(request: Extract<Call, { op: 'serviceStart' }>): Promise<ServiceInfo> {
    if (this.#stopping) throw new Error('The runtime is stopping.');
    if (this.#services.has(request.id)) throw new Error(`Service ${request.id} exists`);
    const { workspaceId, command, cwd, env } = request.spec;
    const owned = await OwnedProcess.start({ command, cwd, env });
    // Stopped while it started: it must not outlive the runtime's own stop. A call, not a property
    // read: the compiler would otherwise assume the await cannot change it.
    if (this.#isStopping()) {
      await owned.stop().catch(() => undefined);
      throw new Error('The runtime is stopping.');
    }
    const service: HostedService = { id: request.id, workspaceId, owned };
    this.#services.set(request.id, service);
    // An app that stops reading does not make the runtime hold its output without bound: past
    // the backlog, live output is skipped, and the app is told so when it can read again. The last
    // 256 KB stay in the service's log, and its end goes with the exit.
    let skippedFor: Controller | undefined;
    const send = (controller: Controller, text: string) => {
      controller.send({ t: 'serviceOutput', id: request.id, text });
    };
    owned.onOutput((text) => {
      const controller = this.#controller;
      if (!controller) return;
      if (controller.backlog >= maxOutputBacklog) {
        skippedFor = controller;
        return;
      }
      if (skippedFor === controller) send(controller, skippedNotice);
      skippedFor = undefined;
      send(controller, text);
    });
    void owned.exited.then((exit) => {
      if (this.#services.get(request.id) !== service) return;
      const controller = this.#controller;
      if (!controller) return;
      if (skippedFor === controller) {
        send(controller, `${skippedNotice}${owned.output.slice(-finalOutputBytes)}`);
      }
      controller.send({ t: 'serviceExit', id: request.id, exit });
    });
    this.#log('started service', request.id, 'group', owned.group);
    return serviceInfo(service);
  }

  /** Stops the service's whole group and forgets it. A service already forgotten is stopped. */
  async stopService(id: string, graceMs: number): Promise<{ escalated: boolean }> {
    const service = this.#services.get(id);
    if (!service) return { escalated: false };
    const result = await service.owned.stop({ graceMs });
    if (this.#services.get(id) === service) this.#services.delete(id);
    this.#checkIdle();
    return result;
  }

  #log(...args: unknown[]): void {
    this.#options.log?.(...args);
  }
}

/** The authenticated app's connection: its calls and the output of what it attached to. */
class Controller {
  readonly #runtime: RuntimeServer;
  readonly #socket: Socket;
  readonly send: (message: RuntimeMessage) => void;
  readonly #rotated: () => void;
  readonly #attachments = new Map<number, TerminalAttachment>();

  constructor(
    runtime: RuntimeServer,
    socket: Socket,
    send: (message: RuntimeMessage) => void,
    rotated: () => void,
  ) {
    this.#runtime = runtime;
    this.#socket = socket;
    this.send = send;
    this.#rotated = rotated;
  }

  /** Bytes written to the app that it has not read yet. */
  get backlog(): number {
    return this.#socket.writableLength;
  }

  close(): void {
    this.#socket.end();
    this.#socket.destroy();
  }

  detachAll(): void {
    for (const attachment of this.#attachments.values()) attachment.detach();
    this.#attachments.clear();
  }

  receive(message: unknown): void {
    const parsed = call.safeParse(message);
    if (!parsed.success) {
      const seq = (message as { seq?: unknown } | null)?.seq;
      if (typeof seq === 'number') {
        this.send({ t: 'result', seq, ok: false, error: 'malformed call' });
      }
      return;
    }
    const { seq } = parsed.data;
    Promise.resolve()
      .then(() => this.#run(parsed.data))
      .then(
        (value: unknown) => {
          this.send({ t: 'result', seq, ok: true, value: value ?? null });
        },
        (error: unknown) => {
          this.send({
            t: 'result',
            seq,
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          });
        },
      );
  }

  #run(request: Call): unknown {
    const runtime = this.#runtime;
    switch (request.op) {
      case 'rotated':
        this.#rotated();
        return null;
      case 'create':
        return runtime.createSession(request).info;
      case 'write':
        runtime
          .session(request.id)
          .write(request.binary ? Buffer.from(request.data, 'latin1') : request.data);
        return null;
      case 'paste':
        runtime.session(request.id).paste(request.text, request.submit);
        return null;
      case 'resize':
        runtime.session(request.id).resize(request.size);
        return null;
      case 'kill':
        runtime.session(request.id).kill(request.signal);
        return null;
      case 'rename':
        runtime.session(request.id).rename(request.name);
        return null;
      case 'setResumeId':
        runtime.session(request.id).setResumeId(request.resumeId);
        return null;
      case 'foregroundJob':
        return runtime
          .session(request.id)
          .foregroundJob()
          .then((job) => job ?? null);
      case 'screenText':
        return runtime.session(request.id).screenText(request.count);
      case 'agentRunning':
        return runtime.session(request.id).agentRunning();
      case 'sendToAgent':
        return runtime.session(request.id).sendToAgent(request.text);
      case 'attach': {
        const { attachment } = request;
        this.#attachments.get(attachment)?.detach();
        this.#attachments.set(
          attachment,
          runtime.session(request.id).attach({
            reset: (snapshot) => {
              this.send({ t: 'reset', attachment, snapshot });
            },
            data: (data) => {
              this.send({ t: 'data', attachment, data });
            },
            exit: (exit) => {
              this.send({ t: 'exit', attachment, exit });
            },
          }),
        );
        return null;
      }
      case 'detach':
        this.#attachments.get(request.attachment)?.detach();
        this.#attachments.delete(request.attachment);
        return null;
      case 'ack':
        this.#attachments.get(request.attachment)?.ack(request.chars);
        return null;
      case 'end':
        return runtime.removeSession(request.id, (session) => session.end(request.graceMs));
      case 'dispose':
        void runtime.removeSession(request.id, (session) => {
          session.dispose();
          return session.ended;
        });
        return null;
      case 'serviceStart':
        return runtime.startService(request);
      case 'serviceStop':
        return runtime.stopService(request.id, request.graceMs);
      case 'shutdown':
        // Answered first: the app waits for the socket to close as the sign everything ended.
        setImmediate(() => void runtime.stop());
        return null;
    }
  }
}

function serviceInfo({ id, workspaceId, owned }: HostedService): ServiceInfo {
  return { id, workspaceId, group: owned.group, output: owned.output, exit: owned.exit ?? null };
}
