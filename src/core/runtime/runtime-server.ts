import type { Socket } from 'node:net';
import type { TerminalSessionId } from '@shared/terminal';
import { OwnedProcess } from '../process/owned-process';
import { TerminalSession, type TerminalAttachment } from '../terminal/terminal-session';
import { claimEndpoint, removeIdentity, writeIdentity, type RuntimePaths } from './endpoint';
import {
  call,
  hello,
  lineReader,
  protocolVersion,
  type Call,
  type RuntimeIdentity,
  type RuntimeMessage,
  type ServiceInfo,
} from './protocol';

/** Unread bytes past which a service's live output is no longer sent to the app. */
const maxOutputBacklog = 4 * 1024 * 1024;

const skippedNotice = '\n[Disnodo skipped output it could not show in time]\n';
const finalOutputBytes = 16 * 1024;
/** A connection that has not said hello by then is dropped. */
const helloMs = 5_000;

interface HostedService {
  readonly id: string;
  readonly workspaceId: ServiceInfo['workspaceId'];
  readonly owned: OwnedProcess;
}

interface RuntimeServerOptions {
  readonly paths: RuntimePaths;
  readonly build: string;
  readonly idleMs?: number;
  readonly log?: (...args: unknown[]) => void;
  readonly onExit?: () => void;
}

/** Holds sessions and services while the app comes and goes; exits when idle with no app connected. */
export class RuntimeServer {
  readonly #options: RuntimeServerOptions;
  readonly #sessions = new Map<TerminalSessionId, TerminalSession>();
  /** Exited services stay until the app takes in how they ended, even with no app connected. */
  readonly #services = new Map<string, HostedService>();
  #controller: Controller | undefined;
  #release: (() => void) | undefined;
  #idleTimer: NodeJS.Timeout | undefined;
  #stopping = false;
  readonly identity: RuntimeIdentity;

  constructor(options: RuntimeServerOptions) {
    this.#options = options;
    this.identity = {
      pid: process.pid,
      protocol: protocolVersion,
      build: options.build,
      startedAt: Date.now(),
    };
  }

  async start(): Promise<boolean> {
    const claimed = await claimEndpoint(this.#options.paths.socket, (socket) => {
      this.#serve(socket);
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

  #serve(socket: Socket): void {
    if (this.#stopping) {
      socket.destroy();
      return;
    }
    let controller: Controller | undefined;
    const send = (message: RuntimeMessage) => {
      if (!socket.destroyed) socket.write(`${JSON.stringify(message)}\n`);
    };
    const refuse = (reason: string) => {
      send({ t: 'refused', reason });
      socket.end();
      socket.destroy();
    };
    const helloTimer = setTimeout(() => {
      if (!controller) socket.destroy();
    }, helloMs);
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
          if (controller) {
            controller.receive(message);
            return;
          }
          // Only a hello takes control: a liveness probe connects and says nothing.
          const parsed = hello.safeParse(message);
          if (!parsed.success) {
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
          controller = this.#takeControl(socket, send, parsed.data.keep);
          send({
            t: 'ready',
            runtime: this.identity,
            sessions: [...this.#sessions.values()].map((session) => session.info),
            services: [...this.#services.values()].map(serviceInfo),
          });
        },
        () => {
          refuse('message too long');
        },
      ),
    );
    socket.on('error', () => undefined);
    socket.on('close', () => {
      clearTimeout(helloTimer);
      if (controller && this.#controller === controller) {
        controller.detachAll();
        this.#controller = undefined;
        if (!controller.keep) {
          this.#log('app disconnected; it keeps nothing running');
          void this.stop();
          return;
        }
        this.#log('app disconnected;', this.#sessions.size, 'sessions keep running');
        this.#checkIdle();
      }
    });
  }

  #takeControl(socket: Socket, send: (message: RuntimeMessage) => void, keep: boolean): Controller {
    const previous = this.#controller;
    const controller = new Controller(this, socket, send, keep);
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
    // Past the backlog, live output is skipped and the app told once; the exit carries the log's end.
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
  readonly #attachments = new Map<number, TerminalAttachment>();
  /** Whether sessions outlive this app's connection. */
  keep: boolean;

  constructor(
    runtime: RuntimeServer,
    socket: Socket,
    send: (message: RuntimeMessage) => void,
    keep: boolean,
  ) {
    this.#runtime = runtime;
    this.#socket = socket;
    this.send = send;
    this.keep = keep;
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
      case 'keep':
        this.keep = request.on;
        return null;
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
