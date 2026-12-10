import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import type { Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import type { WorkspaceId } from '@shared/workspace';
import { liveGroupMembers } from './inspect';

/**
 * Runs as the leader of a new process group. If the runtime dies, even by SIGKILL, the lifeline
 * pipe on fd 3 reaches EOF and the watcher ends the group. The watcher ignores SIGTERM and
 * outlives the command; the runtime ends it once it is alone.
 */
export const supervisorScript = `
sh -c "$1" 3<&- </dev/null &
child=$!
(
  trap '' TERM
  while read -r _ <&3; do :; done
  kill -TERM 0
  sleep 5
  kill -KILL 0
) >/dev/null 2>&1 &
exec 3<&-
wait "$child"
`;

export interface OwnedProcessSpec {
  /** A POSIX shell command line. */
  readonly command: string;
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
}

export interface ProcessExit {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
}

export interface StopResult {
  readonly escalated: boolean;
}

/** A recipe's running service: started here, or held by the persistent runtime. */
export interface ServiceProcess {
  readonly persistent: boolean;
  readonly group: number;
  readonly exit: ProcessExit | undefined;
  readonly exited: Promise<ProcessExit>;
  readonly output: string;
  onOutput(listener: (chunk: string) => void): () => void;
  stop(options?: { graceMs?: number }): Promise<StopResult>;
}

export type ServiceStarter = (
  workspaceId: WorkspaceId,
  spec: OwnedProcessSpec,
) => Promise<ServiceProcess>;

export const startLocalService: ServiceStarter = (_workspaceId, spec) => OwnedProcess.start(spec);

const outputLimit = 256 * 1024;
const groupWatchMs = 250;
const groupCountMs = 2_000;
const stopCountMs = 100;
/** Processes left in the group may hold the pipes open. */
const drainLimitMs = 250;

/** A command identified by its process group, so stopping it stops everything it started. POSIX only. */
export class OwnedProcess implements ServiceProcess {
  readonly persistent = false;
  readonly #group: number;
  readonly #listeners = new Set<(chunk: string) => void>();
  #output = '';
  #exit: ProcessExit | undefined;
  /** Once the group is seen empty its ID may belong to unrelated processes. */
  #groupGone = false;
  readonly exited: Promise<ProcessExit>;

  private constructor(child: ChildProcess, group: number) {
    this.#group = group;
    const record = (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      this.#output = (this.#output + text).slice(-outputLimit);
      for (const listener of this.#listeners) listener(text);
    };
    child.stdout?.on('data', record);
    child.stderr?.on('data', record);
    this.exited = new Promise((resolve) => {
      child.once('exit', (code, signal) => {
        const exit = { code, signal };
        this.#exit = exit;
        this.#watchGroup();
        // 'exit' can arrive before the last output is read; let the pipes drain first.
        void drained([child.stdout, child.stderr]).then(() => {
          resolve(exit);
        });
      });
    });
  }

  static async start(spec: OwnedProcessSpec): Promise<OwnedProcess> {
    if (process.platform === 'win32') throw new Error('Owned processes require a POSIX platform');
    const child = spawn('/bin/sh', ['-c', supervisorScript, 'disnodo-supervisor', spec.command], {
      cwd: spec.cwd,
      env: { ...spec.env },
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe', 'pipe'],
    });
    await new Promise<void>((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });
    if (child.pid === undefined) throw new Error(`Failed to start: ${spec.command}`);
    return new OwnedProcess(child, child.pid);
  }

  get group(): number {
    return this.#group;
  }

  get exit(): ProcessExit | undefined {
    return this.#exit;
  }

  get output(): string {
    return this.#output;
  }

  onOutput(listener: (chunk: string) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  isGroupAlive(): boolean {
    return this.#signal(0);
  }

  /** SIGTERM, then SIGKILL after `graceMs`; resolves once the group is empty. */
  async stop({ graceMs = 5_000 }: { graceMs?: number } = {}): Promise<StopResult> {
    if (!this.#signal('SIGTERM')) return { escalated: false };
    if (await this.#waitForExit(graceMs, true)) return { escalated: false };
    this.#signal('SIGKILL');
    if (!(await this.#waitForExit(2_000))) {
      throw new Error(`Process group ${this.#group} survived SIGKILL`);
    }
    return { escalated: true };
  }

  /** Watches until the group empties, so a later stop never signals whoever reuses its ID. */
  #watchGroup(): void {
    const gone = () => {
      try {
        return !this.#signal(0);
      } catch {
        // A member that cannot be signalled is alive.
        return false;
      }
    };
    if (gone() || this.#endLoneWatcher()) return;
    let counted = Date.now();
    const timer = setInterval(() => {
      if (gone()) {
        clearInterval(timer);
      } else if (Date.now() - counted >= groupCountMs) {
        counted = Date.now();
        if (this.#endLoneWatcher()) clearInterval(timer);
      }
    }, groupWatchMs);
    timer.unref();
  }

  /** Ends the lifeline watcher once it is alone in the group; true when it did. */
  #endLoneWatcher(): boolean {
    const members = liveGroupMembers(this.#group);
    if (members === undefined || members > 1) return false;
    this.#signal('SIGKILL');
    return true;
  }

  #signal(signal: NodeJS.Signals | 0): boolean {
    if (this.#groupGone) return false;
    try {
      process.kill(-this.#group, signal);
      return true;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      // macOS answers EPERM, not ESRCH, for a group of only zombies; a live member keeps the error.
      if (code !== 'ESRCH' && !(code === 'EPERM' && liveGroupMembers(this.#group) === 0))
        throw error;
      this.#groupGone = true;
      return false;
    }
  }

  async #waitForExit(timeoutMs: number, endWatcher = false): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    let counted = Date.now();
    while (this.#signal(0)) {
      if (Date.now() >= deadline) return false;
      if (endWatcher && Date.now() - counted >= stopCountMs) {
        counted = Date.now();
        this.#endLoneWatcher();
      }
      await delay(25);
    }
    return true;
  }
}

async function drained(streams: readonly (Readable | null)[]): Promise<void> {
  const ends = streams
    .filter((stream): stream is Readable => stream !== null && !stream.readableEnded)
    .map((stream) => once(stream, 'end').catch(() => undefined));
  await Promise.race([Promise.all(ends), delay(drainLimitMs, undefined, { ref: false })]);
}
