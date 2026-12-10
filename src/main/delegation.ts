import { createHash, randomBytes } from 'node:crypto';
import { chmod, mkdir, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server, type Socket } from 'node:net';
import { delimiter, dirname, join } from 'node:path';
import { z } from 'zod';
import { agentIds, agentName, agentProvider, type AgentId } from '@shared/agents';
import { needKinds, sessionActivity, sessionNeeds } from '@shared/attention';
import {
  delegationEnv,
  type DelegateStatus,
  type DelegationRequest,
  type DelegationResponse,
} from '@shared/delegation';
import type { TerminalSessionId } from '@shared/terminal';
import type { WorkspaceId, WorkspaceInfo } from '@shared/workspace';
import type { TerminalHost } from '../core/terminal/terminal-host';
import type { WorkspaceManager } from '../core/workspace/manager';
import type { Caller, DelegationLink, KeptDelegations } from './delegation-store';
import type { TerminalLauncher } from './terminal-bridge';

/** A request is one line of JSON. */
const requestLimit = 256 * 1024;
const defaultLines = 40;
const delegateSize = { cols: 120, rows: 36 };

const request = z.object({
  token: z.string().regex(/^[0-9a-f]{48}$/),
  request: z.discriminatedUnion('op', [
    z.object({
      op: z.literal('new'),
      name: z.string().min(1).max(80),
      task: z.string().min(1).max(100_000),
      agent: z.enum(agentIds).optional(),
      // A ref the caller's checkout names; never an option.
      from: z
        .string()
        .regex(/^[^-\s][^\s]{0,255}$/)
        .optional(),
    }),
    z.object({ op: z.literal('list') }),
    z.object({
      op: z.literal('show'),
      target: z.string().min(1).max(200),
      lines: z.number().int().min(1).max(2_000).optional(),
    }),
    z.object({
      op: z.literal('send'),
      target: z.string().min(1).max(200),
      text: z.string().min(1).max(100_000),
    }),
  ]),
});

interface Delegate {
  /** Changes only when that exact session is resumed. */
  parentSession: TerminalSessionId;
  readonly parentWorkspaceId: WorkspaceId;
  readonly workspaceId: WorkspaceId;
  sessionId: TerminalSessionId;
  askedAt: number;
  /** Seen working since `askedAt`. */
  worked: boolean;
  /** Not yet followed into a session of this run; if its record goes, it cannot be followed. */
  fromEarlierRun: boolean;
}

interface Holder extends Caller {
  /** Its session has run, so a missing session means ended, not yet to start. */
  seen: boolean;
}

const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');

export interface DelegationOptions {
  /** Where the socket and the `disnodo` command live. */
  readonly dir: string;
  readonly cliPath: string;
  readonly host: TerminalHost;
  readonly manager: WorkspaceManager;
  readonly store: KeptDelegations;
  readonly launch: TerminalLauncher;
  readonly defaultAgent: () => AgentId;
}

/**
 * Serves the `disnodo` command over a socket only the user can open. Each terminal gets its own
 * token, which reaches only the work its session delegated and is revoked once that session
 * ends. After a restart the work is reached again only from the same agent session, resumed.
 */
export class Delegation {
  readonly #options: DelegationOptions;
  /** By token hash. */
  readonly #callers = new Map<string, Holder>();
  /** Oldest first. */
  #delegates: Delegate[] = [];
  #server: Server | undefined;
  #unsubscribe: (() => void) | undefined;

  constructor(options: DelegationOptions) {
    this.#options = options;
  }

  get socketPath(): string {
    return join(this.#options.dir, 'control.sock');
  }

  get binDir(): string {
    return join(this.#options.dir, 'bin');
  }

  envFor(caller: Caller, path: string | undefined): Record<string, string> {
    const token = randomBytes(24).toString('hex');
    const hash = tokenHash(token);
    this.#callers.set(hash, { ...caller, seen: false });
    this.#keep('a terminal’s token', (store) => {
      store.issue({ hash, ...caller });
    });
    return {
      [delegationEnv.socket]: this.socketPath,
      [delegationEnv.token]: token,
      PATH: path ? `${this.binDir}${delimiter}${path}` : this.binDir,
    };
  }

  async start(): Promise<void> {
    this.#load();
    await mkdir(this.binDir, { recursive: true, mode: 0o700 });
    const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;
    await writeFile(
      join(this.binDir, 'disnodo'),
      `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec ${quote(process.execPath)} ${quote(this.#options.cliPath)} "$@"\n`,
      { mode: 0o755 },
    );
    // Left by a run that ended without closing it.
    await rm(this.socketPath, { force: true });
    const server = createServer((socket) => {
      this.#serve(socket);
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(this.socketPath, () => {
        server.off('error', reject);
        resolve();
      });
    });
    await chmod(this.socketPath, 0o600);
    await chmod(dirname(this.socketPath), 0o700).catch(() => undefined);
    this.#server = server;
    // Watched as it happens: a turn can start and end between two requests.
    const { host } = this.#options;
    this.#unsubscribe = host.onChange(() => {
      this.#revokeEnded();
      void this.#settleSuccessions();
      const working = new Set(
        host
          .list()
          .filter((session) => sessionActivity(session).kind === 'working')
          .map(({ id }) => id),
      );
      for (const delegate of this.#delegates) {
        if (working.has(delegate.sessionId)) delegate.worked = true;
      }
    });
  }

  /** Only a past session can be resumed into its delegating place: other work is dropped. */
  #load(): void {
    const { host, store } = this.#options;
    // Past sessions, and live ones the persistent runtime kept through the restart.
    const sessions = new Map(host.list().map((session) => [session.id, session.status.kind]));
    let links: DelegationLink[] = [];
    try {
      links = store.all();
      for (const parent of new Set(links.map(({ parentSession }) => parentSession))) {
        if (!sessions.has(parent)) store.forget(parent);
      }
      // A token outlives the app only with its session.
      for (const caller of store.callers()) {
        if (sessions.get(caller.sessionId) === 'running') {
          this.#callers.set(caller.hash, { ...caller, seen: true });
        } else store.revoke(caller.hash);
      }
    } catch (error) {
      console.error('[delegation] the delegated work of earlier runs cannot be read', error);
    }
    this.#delegates = links
      .filter(({ parentSession }) => sessions.has(parentSession))
      .map(({ delegateSession, ...link }) => ({
        ...link,
        sessionId: delegateSession,
        worked: false,
        fromEarlierRun: (sessions.get(delegateSession) ?? 'past') === 'past',
      }));
  }

  #revokeEnded(): void {
    const sessions = new Map(
      this.#options.host.list().map((session) => [session.id, session.status.kind]),
    );
    for (const [hash, caller] of this.#callers) {
      const kind = sessions.get(caller.sessionId);
      if (kind === 'running') caller.seen = true;
      // Not yet started is not ended.
      if (kind === 'running' || (kind === undefined && !caller.seen)) continue;
      this.#callers.delete(hash);
      this.#keep('the revocation of an ended terminal’s token', (store) => {
        store.revoke(hash);
      });
    }
  }

  /** A resumed session takes its predecessor's place, as delegator and delegate, once it runs. */
  async #settleSuccessions(): Promise<void> {
    const { host } = this.#options;
    for (const [hash, caller] of this.#callers) {
      const past = caller.succeeds;
      const session = past === undefined ? undefined : host.get(caller.sessionId);
      // A resume that failed leaves its terminal a shell, which must not take the work over.
      if (past === undefined || !session || !(await session.agentRunning())) continue;
      if (caller.succeeds !== past) continue;
      caller.succeeds = undefined;
      for (const delegate of this.#delegates) {
        if (delegate.parentSession === past) delegate.parentSession = caller.sessionId;
        if (delegate.sessionId === past) {
          delegate.sessionId = caller.sessionId;
          delegate.fromEarlierRun = false;
        }
      }
      this.#keep('a resumed session’s delegated work', (store) => {
        store.succeed(past, caller.sessionId);
        store.settle(hash);
      });
    }
  }

  /** A failed write costs only what a restart remembers; this run goes on. */
  #keep(what: string, write: (store: KeptDelegations) => void): void {
    try {
      write(this.#options.store);
    } catch (error) {
      console.error(`[delegation] keeping ${what} failed`, error);
    }
  }

  dispose(): void {
    this.#unsubscribe?.();
    this.#server?.close();
    this.#server = undefined;
  }

  #serve(socket: Socket): void {
    let received = '';
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => {
      received += chunk;
      if (received.length > requestLimit) {
        socket.destroy();
        return;
      }
      const end = received.indexOf('\n');
      if (end === -1) return;
      socket.removeAllListeners('data');
      void this.#answer(received.slice(0, end)).then((response) => {
        socket.end(`${JSON.stringify(response)}\n`);
      });
    });
    socket.on('error', () => undefined);
  }

  async #answer(line: string): Promise<DelegationResponse> {
    try {
      const parsed = request.safeParse(JSON.parse(line));
      if (!parsed.success) return { ok: false, error: 'Disnodo did not understand the request.' };
      const { token } = parsed.data;
      // A session's end is announced late; its token goes the moment it has ended.
      this.#revokeEnded();
      const hash = tokenHash(token);
      const refused = {
        ok: false,
        error: 'This terminal was not started by this Disnodo.',
      } as const;
      const caller = this.#callers.get(hash);
      if (!caller) return refused;
      await this.#settleSuccessions();
      // Its terminal may have closed while that waited.
      this.#revokeEnded();
      if (!this.#callers.has(hash)) return refused;
      return { ok: true, value: await this.#handle(caller, parsed.data.request) };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  async #handle(caller: Caller, request: DelegationRequest): Promise<unknown> {
    const { manager, host, launch } = this.#options;
    const owner = caller.sessionId;
    switch (request.op) {
      case 'new': {
        const workspaces = await manager.workspaces();
        const from = workspaces.find((workspace) => workspace.id === caller.workspaceId);
        if (!from || from.archived)
          throw new Error('The workspace this terminal belongs to is gone.');
        const workspace = await manager.createWorkspace(
          from.projectId,
          request.name,
          undefined,
          request.from === undefined ? undefined : { ref: request.from, cwd: from.path },
        );
        const agent = request.agent ?? this.#options.defaultAgent();
        const session = await host.create(
          await launch({
            workspaceId: workspace.id,
            size: delegateSize,
            agent,
            prompt: request.task,
          }),
        );
        const delegate: Delegate = {
          parentSession: owner,
          parentWorkspaceId: caller.workspaceId,
          workspaceId: workspace.id,
          sessionId: session.id,
          askedAt: Date.now(),
          worked: false,
          fromEarlierRun: false,
        };
        this.#delegates.push(delegate);
        this.#keep('delegated work', (store) => {
          store.add({ ...delegate, delegateSession: delegate.sessionId });
        });
        return this.#status(delegate, workspace);
      }
      case 'list': {
        const workspaces = await manager.workspaces();
        return Promise.all(
          this.#of(owner).map((delegate) =>
            this.#status(
              delegate,
              workspaces.find(({ id }) => id === delegate.workspaceId),
            ),
          ),
        );
      }
      case 'show': {
        const { delegate, workspace } = await this.#find(owner, request.target);
        const status = await this.#status(delegate, workspace);
        const screen = await host
          .get(delegate.sessionId)
          ?.screenText(request.lines ?? defaultLines);
        return { ...status, screen: screen ?? '' };
      }
      case 'send': {
        const { delegate } = await this.#find(owner, request.target);
        const session = host.get(delegate.sessionId);
        if (!session && host.list().some(({ id }) => id === delegate.sessionId)) {
          throw new Error(
            'That agent’s session ended with an earlier run of Disnodo, so nothing can be sent to it until the developer resumes it in Disnodo.',
          );
        }
        if (!session) throw new Error('That agent has ended, so nothing can be sent to it.');
        const delivery = await session.sendToAgent(request.text);
        if (!delivery.sent) {
          // An approval is the developer's to answer, never another agent's.
          throw new Error(
            delivery.reason === 'blocked'
              ? `That agent waits on the developer (${delivery.need}), who answers it in Disnodo. Send once it is working again.`
              : 'That agent has ended, so nothing can be sent to it.',
          );
        }
        delegate.askedAt = Date.now();
        delegate.worked = false;
        this.#keep('when a delegate was asked', (store) => {
          store.asked(delegate.workspaceId, delegate.askedAt);
        });
        return { sent: true };
      }
    }
  }

  #of(owner: TerminalSessionId): Delegate[] {
    return this.#delegates.filter(({ parentSession }) => parentSession === owner);
  }

  /** By workspace name, branch or id. */
  async #find(
    owner: TerminalSessionId,
    target: string,
  ): Promise<{ delegate: Delegate; workspace: WorkspaceInfo | undefined }> {
    const workspaces = await this.#options.manager.workspaces();
    const wanted = target.trim().toLowerCase();
    for (const delegate of this.#of(owner)) {
      const workspace = workspaces.find(({ id }) => id === delegate.workspaceId);
      const names = [delegate.workspaceId, workspace?.name, workspace?.branch];
      if (names.some((name) => name?.toLowerCase() === wanted)) return { delegate, workspace };
    }
    throw new Error(
      `No work this terminal delegated is called ${target}. \`disnodo list\` shows what it delegated.`,
    );
  }

  async #status(delegate: Delegate, workspace: WorkspaceInfo | undefined): Promise<DelegateStatus> {
    const { host, manager } = this.#options;
    const session = host.list().find(({ id }) => id === delegate.sessionId);
    const running = (await host.get(delegate.sessionId)?.agentRunning()) ?? false;
    const changes = await manager.changeSummary(delegate.workspaceId).catch(() => null);
    const base = {
      name: workspace?.name ?? '(gone)',
      workspaceId: delegate.workspaceId,
      branch: workspace?.branch ?? '',
      path: workspace?.path ?? '',
      agent: session?.agent ? agentName(session.agent) : 'agent',
      reports:
        session !== undefined &&
        ((session.agent !== undefined && agentProvider(session.agent).integration === 'native') ||
          session.programs.some((record) => record.source === 'agent')),
      changes: changes && {
        files: changes.fileCount,
        additions: changes.additions,
        deletions: changes.deletions,
      },
    };
    if (session?.status.kind === 'past') {
      return {
        ...base,
        state: 'past',
        finished: false,
        detail:
          'Its agent ended with an earlier run of Disnodo. The developer can resume it in Disnodo.',
      };
    }
    if (!session && delegate.fromEarlierRun) {
      return {
        ...base,
        state: 'past',
        finished: false,
        detail:
          'Its agent ended with an earlier run of Disnodo, and the developer closed it or resumed it outside delegation.',
      };
    }
    if (!session || !running) {
      return {
        ...base,
        state: 'ended',
        finished: true,
        detail: 'The agent’s terminal has closed or its program ended.',
      };
    }
    // The sidebar's own reading, so both say the same thing.
    const needs = sessionNeeds(session);
    const blocked = needs.find((need) => needKinds[need.kind].level === 'blocked');
    const activity = sessionActivity(session);
    const latest = session.programs.filter((record) => record.source === 'agent').at(-1);
    const words = latest?.message ?? latest?.title ?? '';
    if (blocked)
      return {
        ...base,
        state: 'waiting',
        finished: true,
        detail: `${needKinds[blocked.kind].word}: ${blocked.fact}`,
      };
    if (activity.kind === 'working')
      return { ...base, state: 'working', finished: false, detail: words };
    // Finished only on the agent's word: a turn it reported ending, or work seen that stopped.
    // Silence is not an answer.
    const turnEnded = session.programs.some(
      (record) =>
        record.source === 'agent' &&
        (record.state === 'done' || record.state === 'error') &&
        record.since >= delegate.askedAt,
    );
    const finished = turnEnded || delegate.worked;
    const ready = needs.find((need) => needKinds[need.kind].level === 'ready');
    if (ready)
      return {
        ...base,
        state: 'ready',
        finished,
        detail: `${needKinds[ready.kind].word}: ${ready.fact}`,
      };
    return { ...base, state: 'idle', finished, detail: words };
  }
}
