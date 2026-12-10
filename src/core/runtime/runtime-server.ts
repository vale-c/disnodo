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

/** Unread bytes past which a service's live output is no longer sent to the app. */
const maxOutputBacklog = 4 * 1024 * 1024;

const skippedNotice = '\n[Disnodo skipped output it could not show in time]\n';
const finalOutputBytes = 16 * 1024;

interface HostedService {
  readonly id: string;
  readonly workspaceId: ServiceInfo['workspaceId'];
  readonly owned: OwnedProcess;
}

interface RuntimeServerOptions {
  readonly paths: RuntimePaths;
  /** The key the app that started this runtime holds. */
  readonly key: Buffer;
  readonly build: string;
  readonly idleMs?: number;
  readonly handshakeMs?: number;
  readonly log?: (...args: unknown[]) => void;
  readonly onExit?: () => void;
}

/**
 * Holds terminal sessions and recipe services while the app comes and goes. One app controls it
 * at a time. It exits when it holds nothing and no app is connected, or when told to shut down.
 */
export class RuntimeServer {
  readonly #options: RuntimeServerOptions;
  readonly #sessions = new Map<TerminalSessionId, TerminalSession>();
  /** Exited services stay until the app takes in how they ended, even with no app connected. */
  readonly #services = new Map<string, HostedService>();
  #keys: Buffer[];
  #controller: Controller | undefined;
  #release: (() => void) | undefined;
  #idleTimer: NodeJS.Timeout | undefined;
  #stopping = false;
  readonly #tls: TlsServer;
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

  /** Resolves false when another runtime already serves this socket. */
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
          // A pending key the app never stored is dropped.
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
    // A method, not the field: the compiler would assume the await cannot change it.
    if (this.#isStopping()) {
      await owned.stop().catch(() => undefined);
      throw new Error('The runtime is stopping.');
    }
    const service: HostedService = { id: request.id, workspaceId, owned };
    this.#services.set(request.id, service);
    // Past the backlog live output is skipped and the app told so once it reads again; the exit
    // carries the log's end.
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
        // Answered first: the app takes the socket closing as the sign everything ended.
        setImmediate(() => void runtime.stop());
        return null;
    }
  }
}

function serviceInfo({ id, workspaceId, owned }: HostedService): ServiceInfo {
  return { id, workspaceId, group: owned.group, output: owned.output, exit: owned.exit ?? null };
}
