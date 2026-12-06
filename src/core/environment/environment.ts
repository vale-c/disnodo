import { OwnedProcess, type ProcessExit } from '../process/owned-process';
import { copyApprovedFiles, type CopyReport } from './files';
import type { PortLease } from './leases';
import { busyPorts } from './ports';
import type { ApprovedRecipe } from './recipe';

export interface EnvironmentSpec {
  /** The trusted project checkout that approved files are copied from. */
  readonly projectRoot: string;
  /** The workspace's own checkout, where commands run. */
  readonly workspaceRoot: string;
  readonly recipe: ApprovedRecipe;
  readonly lease: PortLease;
  /** Environment for commands, already free of runtime-specific variables. */
  readonly baseEnv: Readonly<Record<string, string>>;
}

export type SetupResult =
  | { readonly kind: 'ready'; readonly files: CopyReport }
  | { readonly kind: 'failed'; readonly exit: ProcessExit; readonly output: string }
  | { readonly kind: 'cancelled' };

export type StartResult =
  | { readonly kind: 'started' | 'already-running' }
  | { readonly kind: 'no-run-command' }
  /** Something else listens on the workspace's ports; it is left alone. */
  | { readonly kind: 'port-conflict'; readonly ports: readonly number[] };

export type StopResult =
  | { readonly kind: 'stopped'; readonly escalated: boolean }
  /**
   * The service's group is gone but its ports are still bound, by a process
   * that escaped it. Every later stop checks again until they are free.
   */
  | { readonly kind: 'ports-still-bound'; readonly ports: readonly number[] };

/**
 * One workspace's development environment: explicit, retryable setup and an
 * idempotently started and stopped service, confined to the workspace's
 * leased ports.
 */
export class WorkspaceEnvironment {
  readonly #spec: EnvironmentSpec;
  #service: OwnedProcess | undefined;
  /**
   * Setup, start and stop run one at a time, so overlapping calls never run
   * two setups or start two services, and stop waits for a running setup.
   */
  #lifecycle: Promise<unknown> = Promise.resolve();

  constructor(spec: EnvironmentSpec) {
    this.#spec = spec;
  }

  get service(): OwnedProcess | undefined {
    return this.#service?.exit === undefined ? this.#service : undefined;
  }

  /**
   * Copies approved files that are not already present, then runs the setup
   * command to completion. Safe to repeat after a failure or a fix.
   */
  setup(signal?: AbortSignal): Promise<SetupResult> {
    return this.#serialized(() => this.#setup(signal));
  }

  start(): Promise<StartResult> {
    return this.#serialized(() => this.#start());
  }

  stop(): Promise<StopResult> {
    return this.#serialized(() => this.#stop());
  }

  async #setup(signal: AbortSignal | undefined): Promise<SetupResult> {
    if (signal?.aborted) return { kind: 'cancelled' };
    const { projectRoot, workspaceRoot, recipe } = this.#spec;
    const files = await copyApprovedFiles(projectRoot, workspaceRoot, recipe.files);
    if (!recipe.setup) return { kind: 'ready', files };
    if (signal?.aborted) return { kind: 'cancelled' };

    const setup = await OwnedProcess.start({
      command: recipe.setup,
      cwd: workspaceRoot,
      env: this.#env(),
    });
    // Set only when the abort stops a command that is still running; a
    // command that already exited reports how it exited.
    let cancelling: Promise<unknown> | undefined;
    const abort = () => {
      if (setup.exit === undefined) cancelling ??= setup.stop();
    };
    signal?.addEventListener('abort', abort, { once: true });
    // The listener never fires for an abort that arrived while the command started.
    if (signal?.aborted) abort();
    try {
      const exit = await setup.exited;
      if (cancelling) return { kind: 'cancelled' };
      return exit.code === 0
        ? { kind: 'ready', files }
        : { kind: 'failed', exit, output: setup.output };
    } finally {
      signal?.removeEventListener('abort', abort);
      await cancelling;
      // Background processes left by setup do not outlive it.
      if (setup.isGroupAlive()) await setup.stop();
    }
  }

  async #start(): Promise<StartResult> {
    if (this.service) return { kind: 'already-running' };
    const { recipe, workspaceRoot, lease } = this.#spec;
    if (!recipe.run) return { kind: 'no-run-command' };
    // A service that exited on its own may have left processes in its group.
    await this.#service?.stop();
    const busy = await busyPorts(lease.ports);
    if (busy.length > 0) return { kind: 'port-conflict', ports: busy };
    this.#service = await OwnedProcess.start({
      command: recipe.run,
      cwd: workspaceRoot,
      env: this.#env(),
    });
    return { kind: 'started' };
  }

  async #stop(): Promise<StopResult> {
    const service = this.#service;
    if (!service) return { kind: 'stopped', escalated: false };
    const { escalated } = await service.stop();
    const busy = await busyPorts(this.#spec.lease.ports);
    // The service is forgotten only once its ports are free, so a repeated
    // stop, or a refused start, keeps reporting what still holds them.
    if (busy.length > 0) return { kind: 'ports-still-bound', ports: busy };
    this.#service = undefined;
    return { kind: 'stopped', escalated };
  }

  #serialized<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.#lifecycle.then(operation);
    this.#lifecycle = result.catch(() => undefined);
    return result;
  }

  #env(): Record<string, string> {
    const { baseEnv, lease } = this.#spec;
    const [first = 0] = lease.ports;
    return {
      ...baseEnv,
      PORT: String(first),
      DISNODO_PORT_BASE: String(first),
      DISNODO_PORT_COUNT: String(lease.ports.length),
    };
  }
}
