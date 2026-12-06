import { setTimeout as delay } from 'node:timers/promises';
import type { EnvironmentState, OutputSlice, ServicePage } from '@shared/workspace';
import { OwnedProcess, type ProcessExit } from '../process/owned-process';
import { copyApprovedFiles, type CopyReport } from './files';
import type { PortLease } from './leases';
import { ownedListeners, type Listener } from './listeners';
import { busyPorts } from './ports';
import type { ApprovedRecipe } from './recipe';

export interface EnvironmentSpec {
  /** The trusted project checkout that approved files are copied from. */
  readonly projectRoot: string;
  /** The workspace's own checkout, where commands run. */
  readonly workspaceRoot: string;
  readonly lease: PortLease;
  /** Environment for commands, already free of runtime-specific variables. */
  readonly baseEnv: Readonly<Record<string, string>>;
  /** Setup finished successfully for `recipe`. */
  readonly onSetupReady?: (recipe: ApprovedRecipe) => void;
  /** The state changed. */
  readonly onChange?: () => void;
  /** Output was appended. */
  readonly onOutput?: () => void;
}

export type SetupResult =
  | { readonly kind: 'ready'; readonly files: CopyReport }
  | { readonly kind: 'failed'; readonly exit: ProcessExit | null; readonly output: string }
  | { readonly kind: 'cancelled' };

export type StartResult =
  | { readonly kind: 'started' | 'already-running' | 'no-run-command' }
  /** Something else listens on the workspace's ports; it is left alone. */
  | { readonly kind: 'port-conflict'; readonly ports: readonly number[] }
  /** Setup ran first and did not succeed, so nothing started. */
  | { readonly kind: 'not-prepared'; readonly setup: SetupResult };

export type StopResult =
  | { readonly kind: 'stopped'; readonly escalated: boolean }
  /**
   * The service's group is gone but its ports are still bound, by a process
   * that escaped it. Every later stop checks again until they are free.
   */
  | { readonly kind: 'ports-still-bound'; readonly ports: readonly number[] };

/** Characters of setup and service output kept for the user. */
const outputLimit = 256 * 1024;
/** How long a page probe waits for an HTTP answer. */
const probeTimeoutMs = 1_000;

/**
 * One workspace's development environment: explicit, retryable setup and an
 * idempotently started and stopped service, confined to the workspace's
 * leased ports. Its page is the first listener the service's own process
 * group holds that answers HTTP, so a page never belongs to another process.
 */
export class WorkspaceEnvironment {
  readonly #spec: EnvironmentSpec;
  #state: EnvironmentState = { phase: 'idle' };
  #service: OwnedProcess | undefined;
  #stopping = false;
  /** Ports outside the lease that the current or last service was seen holding. */
  readonly #seenPorts = new Set<number>();
  /**
   * Setup, start and stop run one at a time, so overlapping calls never run
   * two setups or start two services.
   */
  #lifecycle: Promise<unknown> = Promise.resolve();
  /** Aborts the operation that is running now; stop uses it to cancel setup. */
  #operation: AbortController | undefined;
  #output = '';
  #outputStart = 0;

  constructor(spec: EnvironmentSpec) {
    this.#spec = spec;
  }

  get state(): EnvironmentState {
    return this.#state;
  }

  get service(): OwnedProcess | undefined {
    return this.#service?.exit === undefined ? this.#service : undefined;
  }

  /** Output since offset `since`, or all that is kept when older text was dropped. */
  output(since = 0): OutputSlice {
    const from = Math.min(
      Math.max(since, this.#outputStart),
      this.#outputStart + this.#output.length,
    );
    return {
      start: from,
      end: this.#outputStart + this.#output.length,
      text: this.#output.slice(from - this.#outputStart),
    };
  }

  /**
   * Copies approved files that are not already present, then runs the setup
   * command to completion. Safe to repeat after a failure or a fix.
   */
  setup(recipe: ApprovedRecipe): Promise<SetupResult> {
    return this.#serialized((signal) => this.#setup(recipe, signal));
  }

  /** Starts the service, running setup first when `setupFirst` is set. */
  start(recipe: ApprovedRecipe, { setupFirst = false } = {}): Promise<StartResult> {
    return this.#serialized(async (signal) => {
      if (setupFirst && !this.service) {
        const setup = await this.#setup(recipe, signal);
        if (setup.kind !== 'ready') return { kind: 'not-prepared', setup };
      }
      return this.#start(recipe);
    });
  }

  /** Cancels a running setup, then stops the service and everything in its group. */
  stop(): Promise<StopResult> {
    this.#operation?.abort();
    return this.#serialized(() => this.#stop());
  }

  async #setup(recipe: ApprovedRecipe, signal: AbortSignal): Promise<SetupResult> {
    // A call, not a property read: the compiler would otherwise assume an
    // await cannot change it.
    const aborted = () => signal.aborted;
    if (aborted()) return { kind: 'cancelled' };
    const { projectRoot, workspaceRoot } = this.#spec;
    this.#setState({ phase: 'setting-up', since: Date.now() });
    let files: CopyReport;
    try {
      files = await copyApprovedFiles(projectRoot, workspaceRoot, recipe.files);
    } catch (error) {
      this.#append(`\n${error instanceof Error ? error.message : String(error)}\n`);
      this.#setState({ phase: 'setup-failed', exit: null });
      return { kind: 'failed', exit: null, output: this.output().text };
    }
    for (const file of files.copied) this.#append(`Copied ${file}\n`);
    for (const file of files.skipped) this.#append(`Kept ${file}, which already exists\n`);
    if (!recipe.setup) return this.#setupReady(recipe, files);
    if (aborted()) return this.#setupCancelled();

    this.#append(`\n$ ${recipe.setup}\n`);
    const setup = await OwnedProcess.start({
      command: recipe.setup,
      cwd: workspaceRoot,
      env: this.#env(),
    });
    const stopOutput = setup.onOutput((chunk) => {
      this.#append(chunk);
    });
    // Set only when the abort stops a command that is still running; a
    // command that already exited reports how it exited.
    let cancelling: Promise<unknown> | undefined;
    const abort = () => {
      if (setup.exit === undefined) cancelling ??= setup.stop();
    };
    signal.addEventListener('abort', abort, { once: true });
    // The listener never fires for an abort that arrived while the command started.
    if (aborted()) abort();
    try {
      const exit = await setup.exited;
      if (cancelling) return this.#setupCancelled();
      if (exit.code === 0) return this.#setupReady(recipe, files);
      this.#append(`\n${describeExit(exit)}\n`);
      this.#setState({ phase: 'setup-failed', exit });
      return { kind: 'failed', exit, output: setup.output };
    } finally {
      signal.removeEventListener('abort', abort);
      stopOutput();
      await cancelling;
      // Background processes left by setup do not outlive it.
      if (setup.isGroupAlive()) await setup.stop();
    }
  }

  #setupReady(recipe: ApprovedRecipe, files: CopyReport): SetupResult {
    this.#setState({ phase: 'idle' });
    this.#spec.onSetupReady?.(recipe);
    return { kind: 'ready', files };
  }

  #setupCancelled(): SetupResult {
    this.#append('\nSetup cancelled\n');
    this.#setState({ phase: 'idle' });
    return { kind: 'cancelled' };
  }

  async #start(recipe: ApprovedRecipe): Promise<StartResult> {
    if (this.service) return { kind: 'already-running' };
    const { workspaceRoot, lease } = this.#spec;
    if (!recipe.run) return { kind: 'no-run-command' };
    // A service that exited on its own may have left processes in its group.
    await this.#service?.stop();
    const busy = await busyPorts(lease.ports);
    if (busy.length > 0) {
      this.#setState({ phase: 'port-conflict', ports: busy });
      return { kind: 'port-conflict', ports: busy };
    }
    this.#append(`\n$ ${recipe.run}\n`);
    const service = await OwnedProcess.start({
      command: recipe.run,
      cwd: workspaceRoot,
      env: this.#env(),
    });
    this.#service = service;
    this.#seenPorts.clear();
    service.onOutput((chunk) => {
      this.#append(chunk);
    });
    this.#setState({ phase: 'running', since: Date.now(), page: null });
    void service.exited.then((exit) => {
      if (this.#service !== service || this.#stopping) return;
      this.#append(`\n${describeExit(exit)}\n`);
      // At once, so the preview never shows whatever takes the port next.
      this.#setState({ phase: 'exited', exit });
    });
    void this.#findPage(service);
    return { kind: 'started' };
  }

  /**
   * Polls the service's own listeners until one answers HTTP or the service
   * ends. Servers usually print as they start listening, so output cuts a
   * wait short.
   */
  async #findPage(service: OwnedProcess): Promise<void> {
    let wait = 150;
    let printed = new AbortController();
    const stopWatching = service.onOutput(() => {
      printed.abort();
    });
    try {
      while (this.#service === service && service.exit === undefined && !this.#stopping) {
        const listeners = await ownedListeners(service.group).catch(() => []);
        const leased = this.#spec.lease.ports;
        for (const listener of listeners) {
          if (!leased.includes(listener.port)) this.#seenPorts.add(listener.port);
        }
        const page = await firstPage(preferred(listeners, leased));
        const state = this.#state;
        if (page && this.#service === service && state.phase === 'running') {
          this.#setState({ ...state, page });
          return;
        }
        // Half of each wait always passes, so a service that prints all the
        // time is looked at no more than twice a second.
        await delay(wait / 2);
        // Rejects only when output aborts it.
        await delay(wait / 2, undefined, { signal: printed.signal }).catch(() => undefined);
        printed = new AbortController();
        wait = Math.min(1_000, Math.round(wait * 1.5));
      }
    } finally {
      stopWatching();
    }
  }

  async #stop(): Promise<StopResult> {
    const service = this.#service;
    if (!service) {
      this.#setState({ phase: 'idle' });
      return { kind: 'stopped', escalated: false };
    }
    this.#stopping = true;
    try {
      if (service.exit === undefined) this.#setState({ phase: 'stopping' });
      const { escalated } = await service.stop();
      const busy = await busyPorts([...this.#spec.lease.ports, ...this.#seenPorts]);
      // The service is forgotten only once its ports are free, so a repeated
      // stop, or a refused start, keeps reporting what still holds them.
      if (busy.length > 0) {
        this.#setState({ phase: 'ports-still-bound', ports: busy });
        return { kind: 'ports-still-bound', ports: busy };
      }
      this.#service = undefined;
      this.#setState({ phase: 'idle' });
      return { kind: 'stopped', escalated };
    } finally {
      this.#stopping = false;
    }
  }

  #serialized<T>(operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const result = this.#lifecycle.then(async () => {
      const controller = new AbortController();
      this.#operation = controller;
      try {
        return await operation(controller.signal);
      } finally {
        if (this.#operation === controller) this.#operation = undefined;
      }
    });
    this.#lifecycle = result.catch(() => undefined);
    return result;
  }

  #setState(state: EnvironmentState): void {
    this.#state = state;
    this.#spec.onChange?.();
  }

  #append(text: string): void {
    this.#output += text;
    const excess = this.#output.length - outputLimit;
    if (excess > 0) {
      this.#output = this.#output.slice(excess);
      this.#outputStart += excess;
    }
    this.#spec.onOutput?.();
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

/** PORT first, then the rest of the lease, then any other port the service holds. */
function preferred(listeners: readonly Listener[], leased: readonly number[]): Listener[] {
  const rank = (port: number) => {
    const index = leased.indexOf(port);
    return index === -1 ? leased.length + port : index;
  };
  return [...listeners].sort((a, b) => rank(a.port) - rank(b.port));
}

async function firstPage(listeners: readonly Listener[]): Promise<ServicePage | null> {
  for (const { host, port } of listeners) {
    const address = host.includes(':') ? `[${host}]` : host;
    try {
      const response = await fetch(`http://${address}:${port}/`, {
        redirect: 'manual',
        signal: AbortSignal.timeout(probeTimeoutMs),
      });
      await response.body?.cancel();
      // Any HTTP answer, even an error page, is a page to show.
      return { url: `http://localhost:${port}/`, port };
    } catch {
      // Not HTTP, or not answering yet.
    }
  }
  return null;
}

function describeExit(exit: ProcessExit): string {
  if (exit.signal) return `Ended by ${exit.signal}`;
  return `Exited with code ${String(exit.code)}`;
}
