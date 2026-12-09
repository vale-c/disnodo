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
  /** The trusted project checkout that approved files are copied from. */
  readonly projectRoot: string;
  /** The workspace's own checkout, where commands run. */
  readonly workspaceRoot: string;
  readonly lease: PortLease;
  /** Environment for commands, already free of runtime-specific variables. */
  readonly baseEnv: Readonly<Record<string, string>>;
  /** Starts the service: in the app unless given, which ends it when the app exits. */
  readonly startService?: (spec: OwnedProcessSpec) => Promise<ServiceProcess>;
  /** Setup finished successfully for `recipe`. */
  readonly onSetupReady?: (recipe: ApprovedRecipe) => void;
  /** The state changed. */
  readonly onChange?: () => void;
  /** Output was appended. */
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
  /**
   * The service's group is gone but its ports are still bound, by a process
   * that escaped it. Every later stop checks again until they are free.
   */
  | { readonly kind: 'ports-still-bound'; readonly ports: readonly number[] };

/** How long a page probe waits for an HTTP answer; a first render can take seconds. */
const probeTimeoutMs = 5_000;
/** How long a port that answered without a page waits before it is asked again. */
const notPageRetryMs = 10_000;
/** How long a page on another port stands in while the service may still open PORT. */
const portWaitMs = 60_000;

/**
 * One workspace's development environment: explicit, retryable setup and an
 * idempotently started and stopped service, confined to the workspace's
 * leased ports. Its page is the listener the service's own process group
 * holds that serves a page, PORT first, so a page never belongs to another
 * process.
 */
export class WorkspaceEnvironment {
  readonly #spec: EnvironmentSpec;
  #state: EnvironmentState = { phase: 'idle' };
  #service: ServiceProcess | undefined;
  /** Services a stop was asked for; they no longer report their own exit. */
  readonly #stopped = new WeakSet<ServiceProcess>();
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

  get service(): ServiceProcess | undefined {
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
    return this.#serialized(async (signal): Promise<SetupResult> =>
      this.service ? { kind: 'service-running' } : this.#setup(recipe, signal),
    );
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

  /**
   * Takes in a service the persistent runtime kept running while the app was closed, as if this
   * environment had started it. At once, waiting on nothing: false, taking nothing, when a
   * service already runs here or setup does, which never runs under a service.
   */
  adopt(service: ServiceProcess): boolean {
    if (this.service || this.#state.phase === 'setting-up') return false;
    this.#append(service.output);
    this.#watch(service);
    return true;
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
      const missing = await this.#reportExit(exit);
      this.#setState({ phase: 'setup-failed', since: Date.now(), exit, ...missing });
      return { kind: 'failed' };
    } finally {
      signal.removeEventListener('abort', abort);
      stopOutput();
      await cancelling;
      // Background processes left by setup do not outlive it.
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
    const start = this.#spec.startService ?? ((spec) => OwnedProcess.start(spec));
    const service = await start({ command: recipe.run, cwd: workspaceRoot, env: this.#env() });
    // A kept service taken in meanwhile runs already: this one goes. A call, not a property read:
    // the compiler would otherwise assume the await cannot change it.
    if (this.#hasService()) {
      await service.stop();
      return { kind: 'already-running' };
    }
    this.#watch(service);
    return { kind: 'started' };
  }

  #hasService(): boolean {
    return this.service !== undefined;
  }

  /** Makes `service` the one running: its output, its exit and its page. */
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

  /**
   * Keeps only the seen ports still held once the service's group is gone: a
   * port outside the lease that nothing holds then is no longer the
   * service's, whatever takes it next.
   */
  #keepSeenPorts(held: readonly number[]): void {
    this.#seenPorts.clear();
    for (const port of held) this.#seenPorts.add(port);
  }

  /** Whether the service is the current one and no stop was asked for. */
  #isCurrent(service: ServiceProcess): boolean {
    return this.#service === service && !this.#stopped.has(service);
  }

  /**
   * Polls the service's own listeners until PORT serves a page or the service
   * ends. Until then, the best answer found stands in, for at most
   * `portWaitMs`: a service that ignores PORT never opens it. A stand-in is
   * replaced only by a better answer, never by a helper that turns up later.
   * Servers usually print as they start listening, so output cuts a wait short.
   */
  async #findPage(service: ServiceProcess): Promise<void> {
    const leased = this.#spec.lease.ports;
    let wait = 150;
    let printed = new AbortController();
    let giveUpAt = Infinity;
    let shownRank = Infinity;
    // When ports last answered without a page. They are asked again only now and
    // then: each probe is a line in their log, and a page may follow once they boot.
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
        // Only listeners that could outrank the page shown are asked, all at once:
        // a socket that never answers, or a slow first render, delays no other.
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
    this.#stopped.add(service);
    if (service.exit === undefined) this.#setState({ phase: 'stopping' });
    const { escalated } = await service.stop();
    this.#keepSeenPorts(await busyPorts([...this.#seenPorts]));
    const busy = await busyPorts([...this.#spec.lease.ports, ...this.#seenPorts]);
    // The service is forgotten only once its ports are free, so a repeated
    // stop, or a refused start, keeps reporting what still holds them.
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

  /** A refused start or a repeated stop finds the request it raised before, so it keeps that stamp. */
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

  /**
   * Appends how a command exited. A shell that could not find a command
   * exits 127; that is named, with the fix, instead of the bare code.
   */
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

/** An HTTP answer from one of the service's listeners. */
interface Answer {
  readonly listener: Listener;
  /**
   * Whether it is a page to show: HTML, including a framework's error page,
   * or any answer below 400. An empty 403 from a storage emulator is not.
   */
  readonly page: boolean;
}

/** Added to the rank of an answer that is not a page, past any page's. */
const notPage = 1_000;

/**
 * Where an answer ranks as the service's page, lowest best: pages first, then
 * PORT, the rest of the lease in order, and any other port. Ports outside the
 * lease tie. An answer that is not a page counts only on the lease, where the
 * service was asked to listen; elsewhere it belongs to a helper such as a
 * debugger, a socket server or an emulator. Undefined when it cannot be the page.
 */
function rank(port: number, page: boolean, leased: readonly number[]): number | undefined {
  const index = leased.indexOf(port);
  if (!page && index === -1) return undefined;
  return (page ? 0 : notPage) + (index === -1 ? leased.length : index);
}

/** The answer that ranks best, the lowest port among equals. */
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
    // Not HTTP, or not answering yet.
    return null;
  }
}

function describeExit(exit: ProcessExit): string {
  if (exit.signal) return `Ended by ${exit.signal}`;
  return `Exited with code ${String(exit.code)}`;
}
