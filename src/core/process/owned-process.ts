import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import type { Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import type { WorkspaceId } from '@shared/workspace';
import { liveGroupMembers } from './inspect';

/**
 * Supervisor run by /bin/sh as the leader of a new process group. It starts
 * the command and a watcher of a lifeline pipe on fd 3 whose write end only the
 * runtime holds, then exits with the command's status. If the runtime dies,
 * even by SIGKILL, the pipe reaches EOF and the watcher terminates the whole
 * group: TERM, then KILL after a grace period. The watcher ignores SIGTERM and
 * outlives the command, so it still guards whatever the command left in the
 * group or a stop is still ending; the runtime ends it once it is alone.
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
  /** True when processes ignored SIGTERM for the whole grace period. */
  readonly escalated: boolean;
}

/**
 * A recipe's running service as its environment uses it: started here, or held by the
 * persistent runtime so it keeps running while the app is closed.
 */
export interface ServiceProcess {
  /** Held by the persistent runtime, so a quit that keeps sessions running keeps it too. */
  readonly persistent: boolean;
  readonly group: number;
  readonly exit: ProcessExit | undefined;
  readonly exited: Promise<ProcessExit>;
  /** The most recent combined output, bounded. */
  readonly output: string;
  onOutput(listener: (chunk: string) => void): () => void;
  stop(options?: { graceMs?: number }): Promise<StopResult>;
}

/** Starts a workspace's service, here or in the persistent runtime. */
export type ServiceStarter = (
  workspaceId: WorkspaceId,
  spec: OwnedProcessSpec,
) => Promise<ServiceProcess>;

/** Starts a service in the app, which ends it when the app exits. */
export const startLocalService: ServiceStarter = (_workspaceId, spec) => OwnedProcess.start(spec);

/** Bytes of combined stdout/stderr kept for diagnostics. */
const outputLimit = 256 * 1024;
/** How often a group left behind by a command that exited is looked at. */
const groupWatchMs = 250;
/** How often such a group is counted, to end its watcher once nothing else is left. */
const groupCountMs = 2_000;
/** How often a stop counts the group, to end the watcher once the rest has gone. */
const stopCountMs = 100;
/** How long an exit waits for output: processes left in the group may hold the pipes open. */
const drainLimitMs = 250;

/**
 * A command the runtime owns, identified by its process group rather than a
 * bare PID, so stopping it also stops everything it started in that group.
 * POSIX only.
 */
export class OwnedProcess implements ServiceProcess {
  readonly persistent = false;
  readonly #group: number;
  readonly #listeners = new Set<(chunk: string) => void>();
  #output = '';
  #exit: ProcessExit | undefined;
  /** Set once the group is seen empty; its ID may then belong to unrelated processes. */
  #groupGone = false;
  /** Settles when the supervised command exits, once the output it wrote has been read. */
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

  /** Resolves once the supervisor is running; rejects if it could not be spawned. */
  static async start(spec: OwnedProcessSpec): Promise<OwnedProcess> {
    if (process.platform === 'win32') throw new Error('Owned processes require a POSIX platform');
    const child = spawn('/bin/sh', ['-c', supervisorScript, 'disnodo-supervisor', spec.command], {
      cwd: spec.cwd,
      env: { ...spec.env },
      // A new session makes the supervisor the leader of a fresh process group.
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

  /** The process group ID, which is also the supervisor's PID. */
  get group(): number {
    return this.#group;
  }

  get exit(): ProcessExit | undefined {
    return this.#exit;
  }

  /** The most recent combined output, bounded. */
  get output(): string {
    return this.#output;
  }

  onOutput(listener: (chunk: string) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Whether any process remains in the group, including stragglers after the command exited. */
  isGroupAlive(): boolean {
    return this.#signal(0);
  }

  /**
   * Stops every process in the group: SIGTERM, then SIGKILL for whatever is
   * still running after `graceMs`. Resolves once the group is empty.
   */
  async stop({ graceMs = 5_000 }: { graceMs?: number } = {}): Promise<StopResult> {
    if (!this.#signal('SIGTERM')) return { escalated: false };
    if (await this.#waitForExit(graceMs, true)) return { escalated: false };
    this.#signal('SIGKILL');
    if (!(await this.#waitForExit(2_000))) {
      throw new Error(`Process group ${this.#group} survived SIGKILL`);
    }
    return { escalated: true };
  }

  /**
   * Once the command has exited, its group ID belongs to nobody as soon as the last process it
   * left behind ends, and may then be given to unrelated processes. Looked at until then, so a
   * later stop knows the group is gone instead of signalling whoever holds the ID.
   */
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

  /**
   * Ends the lifeline watcher once it is all that is left of the group, so a command that is done
   * leaves nothing running. True when it did.
   */
  #endLoneWatcher(): boolean {
    const members = liveGroupMembers(this.#group);
    if (members === undefined || members > 1) return false;
    this.#signal('SIGKILL');
    return true;
  }

  /** Signals the group unless it is known to be gone; false when it no longer exists. */
  #signal(signal: NodeJS.Signals | 0): boolean {
    if (this.#groupGone) return false;
    try {
      process.kill(-this.#group, signal);
      return true;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      // macOS answers EPERM, not ESRCH, for a group left with only zombies. Any member still
      // alive keeps the error: the group is the user's own, so it cannot be signalled for a
      // reason Disnodo should not hear about.
      if (code !== 'ESRCH' && !(code === 'EPERM' && liveGroupMembers(this.#group) === 0))
        throw error;
      this.#groupGone = true;
      return false;
    }
  }

  /** True once the group is gone; `endWatcher` also ends the watcher once it is alone. */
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

/** Resolves when every stream has ended, or after `drainLimitMs`, whichever is first. */
async function drained(streams: readonly (Readable | null)[]): Promise<void> {
  const ends = streams
    .filter((stream): stream is Readable => stream !== null && !stream.readableEnded)
    .map((stream) => once(stream, 'end').catch(() => undefined));
  await Promise.race([Promise.all(ends), delay(drainLimitMs, undefined, { ref: false })]);
}
