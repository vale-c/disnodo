import { setTimeout as delay } from 'node:timers/promises';
import { explainMissingTool, type MissingTool } from '@shared/missing-tool';
import { outputLimit, type EnvironmentState, type OutputSlice } from '@shared/workspace';
import { OwnedProcess, type ProcessExit } from '../process/owned-process';
import { copyApprovedFiles, type CopyReport } from './files';
import { commandNotFound, missingTool, notFoundCommand } from './missing';
import { ownedListeners, type Listener } from './listeners';
import { busyPorts, preferredPorts, type PortBlocks, type PortClaim } from './ports';
import type { ApprovedRecipe } from './recipe';

export interface EnvironmentSpec {
  readonly workspaceId: string;
  readonly projectRoot: string;
  readonly workspaceRoot: string;
  readonly portBlocks: PortBlocks;
  readonly baseEnv: Readonly<Record<string, string>>;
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
  /** Run never walks around what the last run left behind. */
  | { readonly kind: 'ports-still-bound'; readonly ports: readonly number[] }
  | { readonly kind: 'not-prepared'; readonly setup: SetupResult };

export type StopResult =
  | { readonly kind: 'stopped'; readonly escalated: boolean }
  /** The service's group is gone but a process that escaped it still holds its ports. */
  | { readonly kind: 'ports-still-bound'; readonly ports: readonly number[] };

const probeTimeoutMs = 5_000;
const notPageRetryMs = 10_000;
/** How long a page on another port stands in while the service may still open PORT. */
const portWaitMs = 60_000;

/** A page is only ever a listener of the service's own process group. */
export class WorkspaceEnvironment {
  readonly #spec: EnvironmentSpec;
  #state: EnvironmentState = { phase: 'idle' };
  #service: OwnedProcess | undefined;
  /** Held from Run until a stop finds its ports free, so what a run leaves behind is never walked around. */
  #block: PortClaim | undefined;
  readonly #stopped = new WeakSet<OwnedProcess>();
  readonly #seenPorts = new Set<number>();
  #lifecycle: Promise<unknown> = Promise.resolve();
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

  /** The first is PORT: the block the service holds, or else the one Run tries first. */
  get ports(): readonly number[] {
    return this.#block?.ports ?? preferredPorts(this.#spec.workspaceId);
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
    const { workspaceId, workspaceRoot, portBlocks } = this.#spec;
    if (!recipe.run) return { kind: 'no-run-command' };
    // A service that exited on its own may have left processes in its group.
    await this.#service?.stop();
    if (this.#block) {
      const busy = await busyPorts(this.#block.ports);
      if (busy.length > 0) return this.#stillBound(busy);
    } else {
      this.#block = await portBlocks.claim(workspaceId);
    }
    this.#append(`\n$ ${recipe.run}\n`);
    const service = await OwnedProcess.start({
      command: recipe.run,
      cwd: workspaceRoot,
      env: this.#env(),
    });
    this.#watch(service);
    return { kind: 'started' };
  }

  #watch(service: OwnedProcess): void {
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

  #isCurrent(service: OwnedProcess): boolean {
    return this.#service === service && !this.#stopped.has(service);
  }

  /** The best answer stands in for up to `portWaitMs`, since a service may ignore PORT; output cuts a wait short. */
  async #findPage(service: OwnedProcess): Promise<void> {
    const block = this.ports;
    let wait = 150;
    let printed = new AbortController();
    let giveUpAt = Infinity;
    let shownRank = Infinity;
    // Each probe is a line in the port's log.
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
          if (!block.includes(listener.port)) this.#seenPorts.add(listener.port);
        }
        // Asked all at once, so a socket that never answers delays no other.
        const candidates = listeners.filter(
          (listener) =>
            Date.now() - (notPages.get(listener.port) ?? -Infinity) >= notPageRetryMs &&
            (rank(listener.port, true, block) ?? Infinity) < shownRank,
        );
        const answers = await Promise.all(candidates.map(probe));
        for (const answer of answers) {
          if (answer && !answer.page) notPages.set(answer.listener.port, Date.now());
        }
        const best = bestAnswer(answers, block);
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
        // Half the wait always passes, so output cannot make this spin.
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
      this.#release();
      this.#setState({ phase: 'idle' });
      return { kind: 'stopped', escalated: false };
    }
    this.#stopped.add(service);
    if (service.exit === undefined) this.#setState({ phase: 'stopping' });
    const { escalated } = await service.stop();
    this.#keepSeenPorts(await busyPorts([...this.#seenPorts]));
    const busy = await busyPorts([...this.ports, ...this.#seenPorts]);
    // Forgotten only once its ports are free, so a repeated stop keeps reporting what holds them.
    if (busy.length > 0) return this.#stillBound(busy);
    this.#service = undefined;
    this.#release();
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

  #stillBound(ports: number[]): { kind: 'ports-still-bound'; ports: number[] } {
    const since = this.#state.phase === 'ports-still-bound' ? this.#state.since : Date.now();
    this.#setState({ phase: 'ports-still-bound', since, ports });
    return { kind: 'ports-still-bound', ports };
  }

  #release(): void {
    this.#block?.release();
    this.#block = undefined;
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
    const [port = 0] = this.ports;
    return { ...this.#spec.baseEnv, PORT: String(port) };
  }
}

interface Answer {
  readonly listener: Listener;
  /** HTML (a framework's error page too) or below 400; an empty 403 from a storage emulator is not. */
  readonly page: boolean;
}

const notPage = 1_000;

/** Lowest ranks best: pages, PORT, the rest of the block, then others. A non-page off the block is a helper (debugger, emulator). */
function rank(port: number, page: boolean, block: readonly number[]): number | undefined {
  const index = block.indexOf(port);
  if (!page && index === -1) return undefined;
  return (page ? 0 : notPage) + (index === -1 ? block.length : index);
}

function bestAnswer(
  answers: readonly (Answer | null)[],
  block: readonly number[],
): { readonly answer: Answer; readonly rank: number } | null {
  let best: { answer: Answer; rank: number } | null = null;
  for (const answer of answers) {
    if (!answer) continue;
    const ranked = rank(answer.listener.port, answer.page, block);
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
