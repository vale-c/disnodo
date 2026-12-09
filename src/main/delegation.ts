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
import type { DelegationLink, DelegationStore } from './delegation-store';
import type { TerminalLauncher } from './terminal-bridge';

/** A request is one line of JSON; nothing an agent sends needs more. */
const requestLimit = 256 * 1024;
/** Screen lines `show` returns unless asked for another number. */
const defaultLines = 40;
/** The size a delegated agent starts at, until someone looks at it. */
const delegateSize = { cols: 120, rows: 36 };

const request = z.object({
  token: z.string().regex(/^[0-9a-f]{48}$/),
  request: z.discriminatedUnion('op', [
    z.object({
      op: z.literal('new'),
      name: z.string().min(1).max(80),
      task: z.string().min(1).max(100_000),
      agent: z.enum(agentIds).optional(),
      // A commit the caller's checkout can name, such as HEAD or a branch; never an option.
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
  /** The session that delegated it, which changes only when that exact session is resumed. */
  parentSession: TerminalSessionId;
  readonly parentWorkspaceId: WorkspaceId;
  readonly workspaceId: WorkspaceId;
  /** The delegate's session, which changes when the developer resumes it. */
  sessionId: TerminalSessionId;
  /** When the agent was last given something to do: its task, or what was sent after. */
  askedAt: number;
  /** Whether the agent has been seen working since then. */
  worked: boolean;
  /**
   * Kept from an earlier run and not yet followed into a session of this one. If its record
   * goes, the developer closed it or resumed it in a way delegation cannot follow.
   */
  fromEarlierRun: boolean;
}

/** The terminal that holds a token. */
export interface Caller {
  readonly workspaceId: WorkspaceId;
  readonly sessionId: TerminalSessionId;
  /**
   * The past session this one resumes, exactly: its delegated work becomes this session's once
   * this session is running. Absent for anything that is not that same agent session.
   */
  succeeds?: TerminalSessionId | undefined;
}

interface Holder extends Caller {
  /** Its session has been seen running, so a token whose session is gone was revoked. */
  seen: boolean;
}

const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');

export interface DelegationOptions {
  /** Where the socket and the `disnodo` command live. */
  readonly dir: string;
  /** The built command-line client. */
  readonly cliPath: string;
  readonly host: TerminalHost;
  readonly manager: WorkspaceManager;
  /** Keeps which session delegated what, and token hashes, across runs; never a token. */
  readonly store: DelegationStore;
  readonly launch: TerminalLauncher;
  readonly defaultAgent: () => AgentId;
}

/**
 * Lets an agent in a Disnodo terminal hand work to another agent: a new workspace in its own
 * project, an agent started there on a task, and that agent's state, screen and input after.
 * The `disnodo` command talks to this over a socket only the user can open. Each terminal gets
 * its own token, and a token reaches only the work its terminal's session delegated. A token
 * lasts as long as its session runs, through restarts of the app while the persistent runtime
 * keeps the session; it is revoked once the session ends. Otherwise, after a restart, the work
 * is reached again only from the same agent session, resumed.
 */
export class Delegation {
  readonly #options: DelegationOptions;
  /** A token's SHA-256 → the terminal that holds it. */
  readonly #callers = new Map<string, Holder>();
  /** Everything delegated, oldest first. */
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

  /** Variables for a new terminal: its token, the socket, and the command. */
  envFor(caller: Caller, path: string | undefined): Record<string, string> {
    const token = randomBytes(24).toString('hex');
    const hash = tokenHash(token);
    this.#callers.set(hash, { ...caller, seen: false });
    try {
      this.#options.store.issue({ hash, ...caller });
    } catch (error) {
      // The token still works in this run; only a restart forgets it.
      console.error('[delegation] keeping a terminal’s token failed', error);
    }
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
    // A socket left by a run that ended without closing it.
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
    // Work is seen as it happens: a turn can start and end between two looks.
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

  /**
   * The work kept from earlier runs. Only a past session can be resumed into its delegating
   * place, so work of any other session is dropped.
   */
  #load(): void {
    const { host, store } = this.#options;
    // Past sessions, and live ones the persistent runtime kept running through the restart.
    const sessions = new Map(host.list().map((session) => [session.id, session.status.kind]));
    let links: DelegationLink[] = [];
    try {
      links = store.all();
      for (const parent of new Set(links.map(({ parentSession }) => parentSession))) {
        if (!sessions.has(parent)) store.forget(parent);
      }
      // A token outlives the app only with its session, which the persistent runtime kept.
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

  /** Revokes the token of each terminal whose session has ended or was closed. */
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
      try {
        this.#options.store.revoke(hash);
      } catch (error) {
        console.error('[delegation] revoking an ended terminal’s token failed', error);
      }
    }
  }

  /**
   * A resumed session takes the place of the one it resumes once it runs: as the session that
   * delegated, and as a delegate. A launch that never started a session passes nothing on.
   */
  async #settleSuccessions(): Promise<void> {
    const { host, store } = this.#options;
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
      try {
        store.succeed(past, caller.sessionId);
        store.settle(hash);
      } catch (error) {
        console.error('[delegation] keeping a resumed session’s delegated work failed', error);
      }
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
      // A session's change is announced late; its token goes the moment it has ended.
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
      return { ok: true, value: await this.#handle(caller.sessionId, caller, parsed.data.request) };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  async #handle(
    owner: TerminalSessionId,
    caller: Caller,
    request: DelegationRequest,
  ): Promise<unknown> {
    const { manager, host, launch, store } = this.#options;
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
        try {
          store.add({ ...delegate, delegateSession: delegate.sessionId });
        } catch (error) {
          console.error('[delegation] keeping delegated work failed', error);
        }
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
          // A prompt for the developer, such as an approval, is theirs to answer, not another agent's.
          throw new Error(
            delivery.reason === 'blocked'
              ? `That agent waits on the developer (${delivery.need}), who answers it in Disnodo. Send once it is working again.`
              : 'That agent has ended, so nothing can be sent to it.',
          );
        }
        delegate.askedAt = Date.now();
        delegate.worked = false;
        try {
          store.asked(delegate.workspaceId, delegate.askedAt);
        } catch (error) {
          console.error('[delegation] keeping when a delegate was asked failed', error);
        }
        return { sent: true };
      }
    }
  }

  /** What `owner` delegated, oldest first. */
  #of(owner: TerminalSessionId): Delegate[] {
    return this.#delegates.filter(({ parentSession }) => parentSession === owner);
  }

  /** A delegate of `owner`, by workspace name, branch or id. */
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
      // Native agents report; another may, and counts once it has.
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
    // The sidebar's own reading of the session, so both say the same thing.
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
    // Finished with what it was last asked only on the agent's word: a turn it reported ending
    // since then, or work seen since then that stopped. Silence is not an answer.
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
