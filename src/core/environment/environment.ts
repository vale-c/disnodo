import { setTimeout as delay } from 'node:timers/promises';
import { explainMissingTool, type MissingTool } from '@shared/missing-tool';
import { outputLimit, type EnvironmentState, type OutputSlice } from '@shared/workspace';
import {
  OwnedProcess,
  type OwnedProcessSpec,
  type ProcessExit,
  type ServiceProcess,
} from '../process/owned-process';
import { copyApprovedFiles, type CopyReport } from './files';
import type { PortLease } from './leases';
import { commandNotFound, missingTool, notFoundCommand } from './missing';
import { ownedListeners, type Listener } from './listeners';
import { busyPorts } from './ports';
import type { ApprovedRecipe } from './recipe';

export interface EnvironmentSpec {
  /** The trusted checkout approved files are copied from. */
  readonly projectRoot: string;
  readonly workspaceRoot: string;
  readonly lease: PortLease;
  readonly baseEnv: Readonly<Record<string, string>>;
  readonly startService: (spec: OwnedProcessSpec) => Promise<ServiceProcess>;
  readonly onSetupReady?: (recipe: ApprovedRecipe) => void;
  readonly onChange?: () => void;
  readonly onOutput?: () => void;
}

export type SetupResult =
  | { readonly kind: 'ready'; readonly files: CopyReport }
  | { readonly kind: 'failed' }
  | { readonly kind: 'cancelled' }
  /** Setup never runs under a running service, which may use what it replaces. */
  | { readonly kind: 'service-running' };

export type StartResult =
  | { readonly kind: 'started' | 'already-running' | 'no-run-command' }
  /** Something else listens on the workspace's ports; it is left alone. */
  | { readonly kind: 'port-conflict'; readonly ports: readonly number[] }
  /** Setup ran first and did not succeed, so nothing started. */
  | { readonly kind: 'not-prepared'; readonly setup: SetupResult };

export type StopResult =
  | { readonly kind: 'stopped'; readonly escalated: boolean }
  /** The service's group is gone but a process that escaped it still holds its ports. */
  | { readonly kind: 'ports-still-bound'; readonly ports: readonly number[] };

const probeTimeoutMs = 5_000;
const notPageRetryMs = 10_000;
/** How long a page on another port stands in while the service may still open PORT. */
const portWaitMs = 60_000;

/**
 * One workspace's development environment: retryable setup and an
 * idempotently started and stopped service on the workspace's leased ports.
 * Its page is only ever a listener of the service's own process group.
 */
export class WorkspaceEnvironment {
  readonly #spec: EnvironmentSpec;
  #state: EnvironmentState = { phase: 'idle' };
  #service: ServiceProcess | undefined;
  readonly #stopped = new WeakSet<ServiceProcess>();
  /** Ports outside the lease the current or last service was seen holding. */
  readonly #seenPorts = new Set<number>();
  #lifecycle: Promise<unknown> = Promise.resolve();
  /** Aborts the running operation; stop uses it to cancel setup. */
  #operation: AbortController | undefined;
  #output = '';
  #outputStart = 0;

  constructor(spec: EnvironmentSpec) {
    this.#spec = spec;
  }

  get state(): EnvironmentState {
    return this.#state;
  }

  get service(): ServiceProcess | undefined {
    return this.#service?.exit === undefined ? this.#service : undefined;
  }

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

  setup(recipe: ApprovedRecipe): Promise<SetupResult> {
    return this.#serialized(async (signal): Promise<SetupResult> =>
      this.service ? { kind: 'service-running' } : this.#setup(recipe, signal),
    );
  }

  start(recipe: ApprovedRecipe, { setupFirst = false } = {}): Promise<StartResult> {
    return this.#serialized(async (signal) => {
      if (setupFirst && !this.service) {
        const setup = await this.#setup(recipe, signal);
        if (setup.kind !== 'ready') return { kind: 'not-prepared', setup };
      }
      return this.#start(recipe);
    });
  }

  /** Takes in a service the runtime kept running while the app was closed; false if one runs or an operation is under way. */
  adopt(service: ServiceProcess): boolean {
    if (this.service || this.#operation) return false;
    this.#append(service.output);
    this.#watch(service);
    return true;
  }

  stop(): Promise<StopResult> {
    this.#operation?.abort();
    return this.#serialized(() => this.#stop());
  }

  async #setup(recipe: ApprovedRecipe, signal: AbortSignal): Promise<SetupResult> {
    // A call, not a property read: the compiler would assume an await cannot change it.
    const aborted = () => signal.aborted;
    if (aborted()) return { kind: 'cancelled' };
    const { projectRoot, workspaceRoot } = this.#spec;
    this.#setState({ phase: 'setting-up', since: Date.now() });
    let files: CopyReport;
    try {
      files = await copyApprovedFiles(projectRoot, workspaceRoot, recipe.files);
    } catch (error) {
      return this.#setupCouldNotRun(error);
    }
    for (const file of files.copied) this.#append(`Copied ${file}\n`);
    for (const file of files.skipped) this.#append(`Kept ${file}, which already exists\n`);
    if (!recipe.setup) return this.#setupReady(recipe, files);
    if (aborted()) return this.#setupCancelled();

    this.#append(`\n$ ${recipe.setup}\n`);
    let setup: OwnedProcess;
    try {
      setup = await OwnedProcess.start({
        command: recipe.setup,
        cwd: workspaceRoot,
        env: this.#env(),
      });
    } catch (error) {
      return this.#setupCouldNotRun(error);
    }
    const stopOutput = setup.onOutput((chunk) => {
      this.#append(chunk);
    });
    let cancelling: Promise<unknown> | undefined;
    const abort = () => {
      if (setup.exit === undefined) cancelling ??= setup.stop();
    };
    signal.addEventListener('abort', abort, { once: true });
    // An abort that arrived while the command started never fires the listener.
    if (aborted()) abort();
    try {
      const exit = await setup.exited;
      if (cancelling) return this.#setupCancelled();
      if (exit.code === 0) return this.#setupReady(recipe, files);
      const missing = await this.#reportExit(exit);
      this.#setState({ phase: 'setup-failed', since: Date.now(), exit, ...missing });
      return { kind: 'failed' };
    } finally {
      signal.removeEventListener('abort', abort);
      stopOutput();
      await cancelling;
      // Background processes setup left do not outlive it.
      if (setup.isGroupAlive()) await setup.stop();
    }
  }

  #setupCouldNotRun(error: unknown): SetupResult {
    this.#append(`\n${error instanceof Error ? error.message : String(error)}\n`);
    this.#setState({ phase: 'setup-failed', since: Date.now(), exit: null });
    return { kind: 'failed' };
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
      this.#setState({
        phase: 'port-conflict',
        since: this.#heldSince('port-conflict'),
        ports: busy,
      });
      return { kind: 'port-conflict', ports: busy };
    }
    this.#append(`\n$ ${recipe.run}\n`);
    const service = await this.#spec.startService({
      command: recipe.run,
      cwd: workspaceRoot,
      env: this.#env(),
    });
    this.#watch(service);
    return { kind: 'started' };
  }

  #watch(service: ServiceProcess): void {
    this.#service = service;
    this.#seenPorts.clear();
    service.onOutput((chunk) => {
      this.#append(chunk);
    });
    this.#setState({ phase: 'running', since: Date.now(), page: null });
    void service.exited.then(async (exit) => {
      if (!this.#isCurrent(service)) return;
      const held = await busyPorts([...this.#seenPorts]);
      if (!this.#isCurrent(service)) return;
      this.#keepSeenPorts(held);
      const missing = await this.#reportExit(exit);
      if (!this.#isCurrent(service)) return;
      // At once, so the preview never shows whatever takes the port next.
      this.#setState({ phase: 'exited', since: Date.now(), exit, ...missing });
    });
    void this.#findPage(service);
  }

  /** Once the group is gone, a seen port nothing holds is no longer the service's. */
  #keepSeenPorts(held: readonly number[]): void {
    this.#seenPorts.clear();
    for (const port of held) this.#seenPorts.add(port);
  }

  #isCurrent(service: ServiceProcess): boolean {
    return this.#service === service && !this.#stopped.has(service);
  }

  /**
   * Polls the service's own listeners until PORT serves a page or the service
   * ends. The best answer so far stands in for at most `portWaitMs`, since a
   * service that ignores PORT never opens it, and only a better answer replaces it.
   * Output cuts a wait short: servers print as they start listening.
   */
  async #findPage(service: ServiceProcess): Promise<void> {
    const leased = this.#spec.lease.ports;
    let wait = 150;
    let printed = new AbortController();
    let giveUpAt = Infinity;
    let shownRank = Infinity;
    // Each probe is a line in the port's log, so a port that answered without a page is asked rarely.
    const notPages = new Map<number, number>();
    const stopWatching = service.onOutput(() => {
      printed.abort();
    });
    const looking = () =>
      this.#isCurrent(service) && service.exit === undefined && Date.now() < giveUpAt;
    try {
      while (looking()) {
        const listeners = await ownedListeners(service.group).catch(() => []);
        for (const listener of listeners) {
          if (!leased.includes(listener.port)) this.#seenPorts.add(listener.port);
        }
        // Asked all at once, so a socket that never answers delays no other.
        const candidates = listeners.filter(
          (listener) =>
            Date.now() - (notPages.get(listener.port) ?? -Infinity) >= notPageRetryMs &&
            (rank(listener.port, true, leased) ?? Infinity) < shownRank,
        );
        const answers = await Promise.all(candidates.map(probe));
        for (const answer of answers) {
          if (answer && !answer.page) notPages.set(answer.listener.port, Date.now());
        }
        const best = bestAnswer(answers, leased);
        const state = this.#state;
        if (
          best &&
          best.rank < shownRank &&
          this.#isCurrent(service) &&
          state.phase === 'running'
        ) {
          const { port } = best.answer.listener;
          this.#setState({ ...state, page: { url: `http://localhost:${port}/`, port } });
          shownRank = best.rank;
          if (shownRank === 0) return;
          giveUpAt = Math.min(giveUpAt, Date.now() + portWaitMs);
        }
        // Half of each wait always passes: a service that prints all the time is looked at at most twice a second.
        await delay(wait / 2);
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
    this.#stopped.add(service);
    if (service.exit === undefined) this.#setState({ phase: 'stopping' });
    const { escalated } = await service.stop();
    this.#keepSeenPorts(await busyPorts([...this.#seenPorts]));
    const busy = await busyPorts([...this.#spec.lease.ports, ...this.#seenPorts]);
    // Forgotten only once its ports are free, so a repeated stop keeps reporting what holds them.
    if (busy.length > 0) {
      this.#setState({
        phase: 'ports-still-bound',
        since: this.#heldSince('ports-still-bound'),
        ports: busy,
      });
      return { kind: 'ports-still-bound', ports: busy };
    }
    this.#service = undefined;
    this.#setState({ phase: 'idle' });
    return { kind: 'stopped', escalated };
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

  /** A repeated refusal keeps the first one's timestamp. */
  #heldSince(phase: 'port-conflict' | 'ports-still-bound'): number {
    return this.#state.phase === phase ? this.#state.since : Date.now();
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

  /** Appends how a command exited, naming the tool when a shell exited 127 for a command it could not find. */
  async #reportExit(exit: ProcessExit): Promise<{ missing?: MissingTool }> {
    const command = exit.code === commandNotFound ? notFoundCommand(this.#output) : undefined;
    if (!command) {
      this.#append(`\n${describeExit(exit)}\n`);
      return {};
    }
    const missing = await missingTool(command, { kind: 'output' }, this.#spec.baseEnv);
    const { problem, fix } = explainMissingTool(missing);
    this.#append(`\n${describeExit(exit)}: ${problem} ${fix}\n`);
    return { missing };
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

interface Answer {
  readonly listener: Listener;
  /** HTML (a framework's error page too) or below 400; an empty 403 from a storage emulator is not. */
  readonly page: boolean;
}

/** Added to the rank of a non-page answer, past any page's. */
const notPage = 1_000;

/**
 * Lowest ranks best: pages before non-pages, then PORT, the rest of the lease
 * in order, then any other port (a tie). A non-page counts only on the lease;
 * elsewhere it is a helper such as a debugger or an emulator.
 */
function rank(port: number, page: boolean, leased: readonly number[]): number | undefined {
  const index = leased.indexOf(port);
  if (!page && index === -1) return undefined;
  return (page ? 0 : notPage) + (index === -1 ? leased.length : index);
}

function bestAnswer(
  answers: readonly (Answer | null)[],
  leased: readonly number[],
): { readonly answer: Answer; readonly rank: number } | null {
  let best: { answer: Answer; rank: number } | null = null;
  for (const answer of answers) {
    if (!answer) continue;
    const ranked = rank(answer.listener.port, answer.page, leased);
    if (ranked === undefined) continue;
    if (
      !best ||
      ranked < best.rank ||
      (ranked === best.rank && answer.listener.port < best.answer.listener.port)
    ) {
      best = { answer, rank: ranked };
    }
  }
  return best;
}

async function probe(listener: Listener): Promise<Answer | null> {
  const address = listener.host.includes(':') ? `[${listener.host}]` : listener.host;
  try {
    const response = await fetch(`http://${address}:${listener.port}/`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(probeTimeoutMs),
    });
    await response.body?.cancel();
    const html = response.headers.get('content-type')?.includes('text/html') ?? false;
    return { listener, page: html || response.status < 400 };
  } catch {
    return null;
  }
}

function describeExit(exit: ProcessExit): string {
  if (exit.signal) return `Ended by ${exit.signal}`;
  return `Exited with code ${String(exit.code)}`;
}
