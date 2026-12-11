import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import type { Readable, Writable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { liveGroupMembers } from './inspect';

/** Leads a new process group; if Disnodo dies, even by SIGKILL, EOF on the fd-3 lifeline makes the watcher end the group. */
export const supervisorScript = `
exec 4<&0
sh -c "$1" 3<&- <&4 4<&- &
exec 4<&-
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

const outputLimit = 256 * 1024;
const groupWatchMs = 250;
const groupCountMs = 2_000;
const stopCountMs = 100;
/** Processes left in the group may hold the pipes open. */
const drainLimitMs = 250;

/** A command identified by its process group, so stopping it stops everything it started. POSIX only. */
export class OwnedProcess {
  readonly #group: number;
  readonly #listeners = new Set<(chunk: string) => void>();
  #output = '';
  #exit: ProcessExit | undefined;
  /** Once the group is seen empty its ID may belong to unrelated processes. */
  #groupGone = false;
  readonly exited: Promise<ProcessExit>;

  private constructor(child: ChildProcess, group: number, captureOutput: boolean) {
    this.#group = group;
    const record = (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      this.#output = (this.#output + text).slice(-outputLimit);
      for (const listener of this.#listeners) listener(text);
    };
    if (captureOutput) {
      child.stdout?.on('data', record);
      child.stderr?.on('data', record);
    }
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
    const child = await OwnedProcess.#spawn(spec, 'ignore');
    return new OwnedProcess(child, child.pid, true);
  }

  static async startPiped(spec: OwnedProcessSpec): Promise<{
    owned: OwnedProcess;
    input: Writable;
    output: Readable;
    errors: Readable;
  }> {
    const child = await OwnedProcess.#spawn(spec, 'pipe');
    const { stdin: input, stdout: output, stderr: errors } = child;
    if (!input || !output || !errors) throw new Error('Failed to open process pipes');
    return { owned: new OwnedProcess(child, child.pid, false), input, output, errors };
  }

  static async #spawn(
    spec: OwnedProcessSpec,
    input: 'ignore' | 'pipe',
  ): Promise<ChildProcess & { pid: number }> {
    const child = spawn('/bin/sh', ['-c', supervisorScript, 'disnodo-supervisor', spec.command], {
      cwd: spec.cwd,
      env: { ...spec.env },
      detached: true,
      stdio: [input, 'pipe', 'pipe', 'pipe'],
    });
    await new Promise<void>((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });
    if (child.pid === undefined) throw new Error(`Failed to start: ${spec.command}`);
    return child as ChildProcess & { pid: number };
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
