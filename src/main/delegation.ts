import { randomBytes } from 'node:crypto';
import { chmod, mkdir, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server, type Socket } from 'node:net';
import { delimiter, dirname, join } from 'node:path';
import { z } from 'zod';
import { agentIds, agentName, type AgentId } from '@shared/agents';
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
  readonly workspaceId: WorkspaceId;
  readonly sessionId: TerminalSessionId;
}

export interface DelegationOptions {
  /** Where the socket and the `disnodo` command live. */
  readonly dir: string;
  /** The built command-line client. */
  readonly cliPath: string;
  readonly host: TerminalHost;
  readonly manager: WorkspaceManager;
  readonly launch: TerminalLauncher;
  readonly defaultAgent: () => AgentId;
}

/**
 * Lets an agent in a Disnodo terminal hand work to another agent: a new workspace in its own
 * project, an agent started there on a task, and that agent's state, screen and input after.
 * The `disnodo` command talks to this over a socket only the user can open. Each terminal gets
 * its own token, and a token reaches only the work its terminal delegated.
 */
export class Delegation {
  readonly #options: DelegationOptions;
  /** Token → the workspace of the terminal that holds it. */
  readonly #callers = new Map<string, WorkspaceId>();
  /** Token → what that terminal delegated, oldest first. */
  readonly #delegates = new Map<string, Delegate[]>();
  #server: Server | undefined;

  constructor(options: DelegationOptions) {
    this.#options = options;
  }

  get socketPath(): string {
    return join(this.#options.dir, 'control.sock');
  }

  get binDir(): string {
    return join(this.#options.dir, 'bin');
  }

  /** Variables for a new terminal in `workspaceId`: its token, the socket, and the command. */
  envFor(workspaceId: WorkspaceId, path: string | undefined): Record<string, string> {
    const token = randomBytes(24).toString('hex');
    this.#callers.set(token, workspaceId);
    return {
      [delegationEnv.socket]: this.socketPath,
      [delegationEnv.token]: token,
      PATH: path ? `${this.binDir}${delimiter}${path}` : this.binDir,
    };
  }

  async start(): Promise<void> {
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
  }

  dispose(): void {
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
      const caller = this.#callers.get(token);
      if (!caller) return { ok: false, error: 'This terminal was not started by this Disnodo.' };
      return { ok: true, value: await this.#handle(token, caller, parsed.data.request) };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  async #handle(token: string, caller: WorkspaceId, request: DelegationRequest): Promise<unknown> {
    const { manager, host, launch } = this.#options;
    switch (request.op) {
      case 'new': {
        const workspaces = await manager.workspaces();
        const from = workspaces.find((workspace) => workspace.id === caller);
        if (!from || from.archived)
          throw new Error('The workspace this terminal belongs to is gone.');
        const workspace = await manager.createWorkspace(from.projectId, request.name);
        const agent = request.agent ?? this.#options.defaultAgent();
        const session = host.create(
          await launch({
            workspaceId: workspace.id,
            size: delegateSize,
            agent,
            prompt: request.task,
          }),
        );
        const delegates = this.#delegates.get(token) ?? [];
        delegates.push({ workspaceId: workspace.id, sessionId: session.id });
        this.#delegates.set(token, delegates);
        return this.#status({ workspaceId: workspace.id, sessionId: session.id }, workspace);
      }
      case 'list': {
        const workspaces = await manager.workspaces();
        return Promise.all(
          (this.#delegates.get(token) ?? []).map((delegate) =>
            this.#status(
              delegate,
              workspaces.find(({ id }) => id === delegate.workspaceId),
            ),
          ),
        );
      }
      case 'show': {
        const { delegate, workspace } = await this.#find(token, request.target);
        const status = await this.#status(delegate, workspace);
        const screen = host.get(delegate.sessionId)?.screenText(request.lines ?? defaultLines);
        return { ...status, screen: screen ?? '' };
      }
      case 'send': {
        const { delegate } = await this.#find(token, request.target);
        const session = host.get(delegate.sessionId);
        if (session?.info.status.kind !== 'running') {
          throw new Error('That agent has ended, so nothing can be sent to it.');
        }
        session.paste(request.text, true);
        return { sent: true };
      }
    }
  }

  /** A delegate of `token`'s terminal, by workspace name, branch or id. */
  async #find(
    token: string,
    target: string,
  ): Promise<{ delegate: Delegate; workspace: WorkspaceInfo | undefined }> {
    const workspaces = await this.#options.manager.workspaces();
    const wanted = target.trim().toLowerCase();
    for (const delegate of this.#delegates.get(token) ?? []) {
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
    const changes = await manager.changeSummary(delegate.workspaceId).catch(() => null);
    const base = {
      name: workspace?.name ?? '(gone)',
      workspaceId: delegate.workspaceId,
      branch: workspace?.branch ?? '',
      path: workspace?.path ?? '',
      agent: session?.agent ? agentName(session.agent) : 'agent',
      changes: changes && {
        files: changes.fileCount,
        additions: changes.additions,
        deletions: changes.deletions,
      },
    };
    if (session?.status.kind !== 'running') {
      return {
        ...base,
        state: 'ended',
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
        detail: `${needKinds[blocked.kind].word}: ${blocked.fact}`,
      };
    if (activity.kind === 'working') return { ...base, state: 'working', detail: words };
    const ready = needs.find((need) => needKinds[need.kind].level === 'ready');
    if (ready)
      return { ...base, state: 'ready', detail: `${needKinds[ready.kind].word}: ${ready.fact}` };
    return { ...base, state: 'idle', detail: words };
  }
}
