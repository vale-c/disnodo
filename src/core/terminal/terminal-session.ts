import { setTimeout as delay } from 'node:timers/promises';
import { SerializeAddon } from '@xterm/addon-serialize';
import { Terminal as HeadlessTerminal } from '@xterm/headless';
import { spawn, type IPty } from 'node-pty';
import { needKinds, sessionNeeds } from '@shared/attention';
import {
  type AgentDelivery,
  flowHighWatermark,
  flowLowWatermark,
  terminalSizeLimits,
  type ProgramRecord,
  type ReportSource,
  type TerminalExit,
  type TerminalSessionId,
  type TerminalSessionInfo,
  type TerminalSize,
  type TerminalStatus,
} from '@shared/terminal';
import { enableUnicode11 } from '@shared/unicode-widths';
import type { WorkspaceId } from '@shared/workspace';
import type { AgentId } from '@shared/agents';
import { launchArguments, processStat } from '../process/inspect';
import {
  applyProgramReport,
  decideSource,
  finishedRecords,
  parseProgramReport,
  programStatusReply,
  ProgramStatusProbes,
  unfinishedAgentState,
  withoutSource,
} from './program-status';
import { programTitle } from './program-title';

export interface LaunchSpec {
  readonly file: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly workspaceId: WorkspaceId;
  /** The title until the program sets one; defaults to the program's file name. */
  readonly name?: string | undefined;
  readonly agent?: AgentId | undefined;
  readonly resumeId?: string | undefined;
  /** Pasted and submitted once the program has drawn and then gone quiet. */
  readonly paste?: string | undefined;
}

/** How long the program must be quiet after drawing before a launch paste is sent. */
const pasteQuietMs = 1_000;
/** A program still drawing after this long gets no launch paste. */
const pasteGiveUpMs = 20_000;
/** Enter after a paste, late enough that the program has taken the paste as text. */
const submitDelayMs = 120;

/** Receives one attachment's ordered output. */
export interface TerminalSink {
  reset(snapshot: string): void;
  data(chunk: string): void;
  exit(exit: TerminalExit): void;
}

export interface TerminalAttachment {
  /** Acknowledges characters the consumer has finished processing. */
  readonly ack: (chars: number) => void;
  readonly detach: () => void;
}

/**
 * A running terminal as the host and the desktop layer use it: a `TerminalSession` in this
 * process, or one that the persistent runtime holds in its own.
 */
export interface HostedSession {
  readonly info: TerminalSessionInfo;
  /** Whether it keeps running when the app quits: true for a session the runtime holds. */
  readonly persistent: boolean;
  /** Settles once the process has exited, even after the session is disposed. */
  readonly ended: Promise<void>;
  attach(sink: TerminalSink): TerminalAttachment;
  write(data: string | Buffer): void;
  paste(text: string, submit: boolean): void;
  resize(size: TerminalSize): void;
  kill(signal?: string): void;
  rename(name: string): void;
  setResumeId(resumeId: string): void;
  /** The job running in the foreground, when it is not the session's own program. */
  foregroundJob(): Promise<string | undefined>;
  screenText(count: number): Promise<string>;
  agentRunning(): Promise<boolean>;
  sendToAgent(text: string): Promise<AgentDelivery>;
  /** Hangs up, kills after `graceMs`, and disposes. */
  end(graceMs: number): Promise<void>;
  /** Hangs up and forgets the session at once. */
  dispose(): void;
}

/** A given name is a label for a row. Anything longer is cut. */
const maxNameLength = 200;
const characters = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** The first `limit` characters as a reader counts them, so none is cut in half. */
function clipped(text: string, limit: number): string {
  let kept = '';
  let count = 0;
  for (const { segment } of characters.segment(text)) {
    if (count++ === limit) break;
    kept += segment;
  }
  return kept;
}

/** Scrollback kept by the runtime mirror and replayed on reattach. */
const mirrorScrollback = 5_000;
/** Session changes within this long reach listeners as one notification. */
const changeCoalesceMs = 50;

/** Anything whose unprocessed output can hold back the process. */
interface Consumer {
  unacked: number;
}

interface Attached extends Consumer {
  readonly sink: TerminalSink;
  /** Output that arrived while the snapshot was being taken. */
  pending: string[] | undefined;
}

export function clampSize(size: TerminalSize): TerminalSize {
  const clamp = (value: number, min: number, max: number) =>
    Math.min(max, Math.max(min, Math.floor(Number.isFinite(value) ? value : min)));
  return {
    cols: clamp(size.cols, terminalSizeLimits.minCols, terminalSizeLimits.maxCols),
    rows: clamp(size.rows, terminalSizeLimits.minRows, terminalSizeLimits.maxRows),
  };
}

/**
 * One pseudo-terminal process plus a headless mirror of its screen. The mirror
 * lets any number of consumers attach, detach and reattach (for example across
 * renderer reloads) without losing the screen, while flow control bounds every
 * buffer between the process and its slowest consumer.
 */
export class TerminalSession implements HostedSession {
  readonly persistent = false;
  readonly #pty: IPty;
  readonly #mirror: HeadlessTerminal;
  readonly #serializer = new SerializeAddon();
  readonly #privateModes: PrivateModes;
  readonly #programStatus: ProgramStatus;
  readonly #mirrorConsumer: Consumer = { unacked: 0 };
  readonly #attached = new Set<Attached>();
  readonly #onChange: () => void;
  readonly #file: string;
  readonly #program: string;
  readonly #launchArgs: readonly string[];
  /** The title the program last set, shown while the user has given no name. */
  #programTitle: string;
  #givenName: string | undefined;
  #launchEnded = false;
  #launchWatch: NodeJS.Timeout | undefined;
  #info: TerminalSessionInfo;
  #lastOutput = Date.now();
  #sawOutput = false;
  #pasteWatch: NodeJS.Timeout | undefined;
  #submitTimer: NodeJS.Timeout | undefined;
  #paused = false;
  #disposed = false;
  #notifyTimer: NodeJS.Timeout | undefined;
  /** Settles once the process has exited, even after the session is disposed. */
  readonly #ended: Promise<void>;

  constructor(
    id: TerminalSessionId,
    spec: LaunchSpec,
    requestedSize: TerminalSize,
    onChange: () => void,
  ) {
    const size = clampSize(requestedSize);
    this.#onChange = onChange;
    this.#file = spec.file;
    this.#program = spec.name ?? basename(spec.file);
    this.#programTitle = this.#program;
    this.#launchArgs = spec.args;
    this.#mirror = new HeadlessTerminal({
      cols: size.cols,
      rows: size.rows,
      scrollback: mirrorScrollback,
      allowProposedApi: true,
    });
    this.#mirror.loadAddon(this.#serializer);
    enableUnicode11(this.#mirror);
    this.#privateModes = new PrivateModes(this.#mirror);
    this.#programStatus = new ProgramStatus(this.#mirror, {
      changed: (programs) => {
        this.#update({ programs });
      },
      foregroundJob: () => this.#foreground(),
      source: () => this.#reportSource(),
      agentEnded: (during) => {
        this.#reportSource();
        // Only a launch seen gone counts. A read that failed has seen nothing.
        if (!this.#launchEnded || this.#info.endedDuring !== undefined) return;
        this.#update({ endedDuring: during, endedAt: Date.now() });
      },
      reply: () => {
        this.#pty.write(programStatusReply);
      },
    });
    this.#pty = spawn(spec.file, [...spec.args], {
      name: spec.env['TERM'] ?? 'xterm-256color',
      cols: size.cols,
      rows: size.rows,
      cwd: spec.cwd,
      env: { ...spec.env },
    });
    this.#info = {
      id,
      workspaceId: spec.workspaceId,
      title: this.#program,
      cwd: spec.cwd,
      size,
      status: { kind: 'running', pid: this.#pty.pid },
      createdAt: Date.now(),
      ...(spec.agent !== undefined && { agent: spec.agent }),
      ...(spec.resumeId !== undefined && { resumeId: spec.resumeId }),
      programs: [],
    };
    if (spec.agent !== undefined) this.#watchLaunch();
    if (spec.paste) this.#pasteWhenSettled(spec.paste);

    // With no window attached, nobody else answers a program's terminal queries (device
    // attributes, cursor position, mode reports), and a program that waits for the answer
    // stalls. An attached window's own terminal answers them instead.
    this.#mirror.onData((reply) => {
      if (this.#attached.size === 0) this.write(reply);
    });
    this.#mirror.onTitleChange((title) => {
      this.#programTitle = programTitle(title, spec.cwd) || this.#program;
      if (this.#givenName === undefined) this.#update({ title: this.#programTitle });
    });
    this.#pty.onData((chunk) => {
      this.#receive(chunk);
    });
    this.#ended = new Promise((resolve) => {
      this.#pty.onExit(({ exitCode, signal }) => {
        // node-pty reports 0 or undefined when no signal ended the process.
        this.#exited({ exitCode, signal: signal === undefined || signal === 0 ? null : signal });
        resolve();
      });
    });
  }

  get info(): TerminalSessionInfo {
    return this.#info;
  }

  /**
   * Gives the session a name of the user's, which holds when its program sets
   * a title. An empty name returns the program's title.
   */
  /** Records the agent's own session id, learned after launch. */
  setResumeId(resumeId: string): void {
    this.#info = { ...this.#info, resumeId };
  }

  rename(name: string): void {
    this.#givenName = clipped(name.trim(), maxNameLength) || undefined;
    this.#update({ title: this.#givenName ?? this.#programTitle });
  }

  /**
   * The foreground job's name while something other than the session's own
   * program runs in it, e.g. "vim" inside a shell. Closing would end it.
   */
  foregroundJob(): Promise<string | undefined> {
    return Promise.resolve(this.#foregroundJobName());
  }

  #foregroundJobName(): string | undefined {
    const job = this.#foreground();
    // While the agent Disnodo launched still runs, it is the session's own program, whatever
    // process group the shell gave it (macOS's bash 3.2 gives its -c command a job of its own).
    // A job the agent starts in a group of its own is still named, where the group can be read.
    if (
      this.#info.agent !== undefined &&
      !this.#launchEnded &&
      (job?.group === undefined || processStat(job.group)?.ppid === this.#pty.pid)
    ) {
      return undefined;
    }
    return job?.name;
  }

  #foreground(): ForegroundJob | undefined {
    if (this.#info.status.kind !== 'running') return undefined;
    const name = this.#pty.process;
    if (!name) return undefined;
    const group = foregroundGroup(this.#pty.pid);
    // When the group cannot be read, compare names: argv[0] on Linux ("/bin/zsh", "-zsh"), the executable on macOS.
    if (group === undefined) {
      const ownProgram = [this.#file, this.#program, `-${this.#program}`].includes(name);
      return ownProgram ? undefined : { name: basename(name) };
    }
    if (group === this.#pty.pid) return undefined;
    const ancestorGroups = processGroupsAbove(group, this.#pty.pid);
    return { name: basename(name), group, ...(ancestorGroups && { ancestorGroups }) };
  }

  /**
   * Closes the latch within a second of the launch shell replacing itself,
   * whether or not a report arrives. A command the new shell `exec`s later
   * could end with the launch arguments again. The first read comes a second
   * after the spawn: between fork and exec a process still shows its parent's
   * arguments.
   */
  #watchLaunch(): void {
    this.#launchWatch = setInterval(() => {
      this.#reportSource();
    }, launchCheckMs);
  }

  /**
   * Whether the agent Disnodo launched here still runs: false once its launch shell has replaced
   * itself with a plain shell, read afresh. When the arguments cannot be read, it is not
   * running: typing must never reach a shell on a guess.
   */
  async agentRunning(): Promise<boolean> {
    // Not before the first launch check: until its exec, the process shows its parent's arguments.
    const young = this.#info.createdAt + launchCheckMs - Date.now();
    if (young > 0) await new Promise((resolve) => setTimeout(resolve, young));
    return this.#agentStillRuns();
  }

  /** `agentRunning` without the wait: only arguments read as the launch's own count. */
  #agentStillRuns(): boolean {
    if (this.#disposed || this.#info.agent === undefined) return false;
    if (this.#info.status.kind !== 'running') return false;
    return this.#reportSource() === 'agent';
  }

  /** Settles once the process has exited, even after the session is disposed. */
  get ended(): Promise<void> {
    return this.#ended;
  }

  #endLaunch(): void {
    this.#launchEnded = true;
    clearInterval(this.#launchWatch);
    this.#launchWatch = undefined;
  }

  /** Who a report arriving now comes from. Closes the latch when the launch is seen gone. */
  #reportSource(): ReportSource {
    if (this.#info.agent === undefined || this.#launchEnded) return 'unverified';
    const read = launchArguments(this.#pty.pid);
    const source = decideSource({
      agent: true,
      launchArgs: this.#launchArgs,
      read,
      ended: false,
    });
    // A failed read vouches for nothing and settles nothing: the next read decides.
    if (source === 'unverified' && read !== 'unreadable') this.#endLaunch();
    return source;
  }

  /** Text is sent as UTF-8; a buffer is sent as-is. */
  write(data: string | Buffer): void {
    if (this.#info.status.kind === 'running') this.#pty.write(data);
  }

  /** The last `count` lines with text on them, screen and scrollback, as plain text. */
  screenText(count: number): Promise<string> {
    return Promise.resolve(this.#screenText(count));
  }

  #screenText(count: number): string {
    const buffer = this.#mirror.buffer.active;
    const text = (row: number) => buffer.getLine(row)?.translateToString(true) ?? '';
    let end = buffer.length;
    while (end > 0 && text(end - 1).trim() === '') end--;
    const lines: string[] = [];
    for (let row = Math.max(0, end - count); row < end; row++) lines.push(text(row));
    return lines.join('\n');
  }

  /**
   * Types `text` into the agent and submits it, only while the agent Disnodo launched here still
   * runs and waits on nobody. Every message Disnodo itself sends an agent comes through here:
   * once the agent exits its terminal is a shell, which would run the text as commands.
   */
  async sendToAgent(text: string): Promise<AgentDelivery> {
    if (!(await this.agentRunning())) return { sent: false, reason: 'ended' };
    const blocked = sessionNeeds(this.#info).find(
      (need) => needKinds[need.kind].level === 'blocked',
    );
    if (blocked) {
      return {
        sent: false,
        reason: 'blocked',
        need: `${needKinds[blocked.kind].word}: ${blocked.fact}`,
      };
    }
    this.paste(text, false);
    // Enter goes a moment later, once the agent has taken the paste; by then it may have ended.
    clearTimeout(this.#submitTimer);
    this.#submitTimer = setTimeout(() => {
      if (this.#agentStillRuns()) this.write('\r');
    }, submitDelayMs);
    return { sent: true };
  }

  /** Sends text as a terminal's paste would; with `submit`, presses Enter after it. */
  paste(text: string, submit: boolean): void {
    const plain = pasteText(text);
    // Unbracketed, a newline would submit early; a carriage return is what Enter sends.
    this.write(
      this.#mirror.modes.bracketedPasteMode
        ? `\x1b[200~${plain}\x1b[201~`
        : plain.replace(/\r?\n/g, '\r'),
    );
    if (submit) {
      clearTimeout(this.#submitTimer);
      this.#submitTimer = setTimeout(() => {
        this.write('\r');
      }, submitDelayMs);
    }
  }

  resize(requested: TerminalSize): void {
    const size = clampSize(requested);
    if (size.cols === this.#info.size.cols && size.rows === this.#info.size.rows) return;
    if (this.#info.status.kind === 'running') this.#pty.resize(size.cols, size.rows);
    this.#mirror.resize(size.cols, size.rows);
    this.#update({ size });
  }

  /** Hangs up the process, as closing a terminal window would. */
  kill(signal = 'SIGHUP'): void {
    if (this.#info.status.kind === 'running') this.#pty.kill(signal);
  }

  /**
   * Starts streaming to `sink`. The first event is always a `reset` with the
   * serialized screen; output produced while it is taken follows it, in order.
   */
  attach(sink: TerminalSink): TerminalAttachment {
    const attached: Attached = { sink, unacked: 0, pending: [] };
    this.#attached.add(attached);
    // Everything written to the mirror before this marker is in the snapshot;
    // everything after it is buffered in `pending`.
    this.#mirror.write('', () => {
      if (!this.#attached.has(attached)) return;
      sink.reset(
        this.#serializer.serialize({ scrollback: mirrorScrollback }) +
          this.#privateModes.serialize(),
      );
      const pending = attached.pending ?? [];
      attached.pending = undefined;
      for (const chunk of pending) this.#deliver(attached, chunk);
      const status = this.#info.status;
      if (status.kind === 'exited') sink.exit({ exitCode: status.exitCode, signal: status.signal });
    });

    return {
      ack: (chars) => {
        attached.unacked = Math.max(0, attached.unacked - chars);
        this.#updateFlow();
      },
      detach: () => {
        this.#attached.delete(attached);
        this.#updateFlow();
      },
    };
  }

  /**
   * Hangs up the process and resolves once it has exited, killing it if it
   * ignores the hangup for `graceMs`, then disposes the session.
   */
  async end(graceMs: number): Promise<void> {
    if (this.#info.status.kind === 'running') {
      this.#pty.kill('SIGHUP');
      if (!(await settlesWithin(this.#ended, graceMs))) {
        this.#pty.kill('SIGKILL');
        await settlesWithin(this.#ended, 1_000);
      }
    }
    this.dispose();
  }

  dispose(): void {
    if (this.#disposed) return;
    this.kill();
    this.#disposed = true;
    clearTimeout(this.#notifyTimer);
    clearInterval(this.#launchWatch);
    clearInterval(this.#pasteWatch);
    clearTimeout(this.#submitTimer);
    this.#programStatus.dispose();
    this.#attached.clear();
    this.#mirror.dispose();
  }

  #receive(chunk: string): void {
    if (this.#disposed) return;
    this.#lastOutput = Date.now();
    this.#sawOutput = true;
    // Before any consumer sees the chunk, so the reply wins the race (see ProgramStatusProbes).
    this.#programStatus.scan(chunk);
    this.#mirrorConsumer.unacked += chunk.length;
    this.#mirror.write(chunk, () => {
      this.#mirrorConsumer.unacked -= chunk.length;
      this.#updateFlow();
    });
    for (const attached of this.#attached) {
      if (attached.pending) attached.pending.push(chunk);
      else this.#deliver(attached, chunk);
    }
    this.#updateFlow();
  }

  #deliver(attached: Attached, chunk: string): void {
    attached.unacked += chunk.length;
    attached.sink.data(chunk);
  }

  #pasteWhenSettled(text: string): void {
    const started = Date.now();
    this.#pasteWatch = setInterval(() => {
      const now = Date.now();
      if (this.#info.status.kind !== 'running' || now - started > pasteGiveUpMs) {
        clearInterval(this.#pasteWatch);
      } else if (this.#sawOutput && now - this.#lastOutput >= pasteQuietMs) {
        clearInterval(this.#pasteWatch);
        // An agent that failed to start leaves its shell, which must not get the prompt.
        void this.sendToAgent(text);
      }
    }, 200);
  }

  #exited(exit: TerminalExit): void {
    if (this.#disposed) return;
    this.#endLaunch();
    this.#update({ status: { kind: 'exited', ...exit } satisfies TerminalStatus });
    this.#programStatus.terminalExited();
    for (const attached of this.#attached) {
      if (!attached.pending) attached.sink.exit(exit);
    }
  }

  #updateFlow(): void {
    if (this.#info.status.kind !== 'running') return;
    let backlog = this.#mirrorConsumer.unacked;
    for (const attached of this.#attached) backlog = Math.max(backlog, attached.unacked);
    if (!this.#paused && backlog > flowHighWatermark) {
      this.#paused = true;
      this.#pty.pause();
    } else if (this.#paused && backlog < flowLowWatermark) {
      this.#paused = false;
      this.#pty.resume();
    }
  }

  #update(patch: Partial<TerminalSessionInfo>): void {
    this.#info = { ...this.#info, ...patch };
    this.#notify();
  }

  #notify(): void {
    // Coalesced: a program can change its title or status on every redraw.
    this.#notifyTimer ??= setTimeout(() => {
      this.#notifyTimer = undefined;
      this.#onChange();
    }, changeCoalesceMs);
  }
}

/** How often to check whether a program that reported work is still in the foreground. */
const foregroundCheckMs = 1_000;
const launchCheckMs = 1_000;
/** A query can be answered at most this often; a `cat`ed file full of queries gets one reply. */
const probeReplyIntervalMs = 100;

/** A job other than the terminal's own program that has the terminal. */
export interface ForegroundJob {
  readonly name: string;
  /** Its process group, where procfs shows it. */
  readonly group?: number;
  /**
   * The process groups of the group leader's ancestors below the terminal's
   * own program, nearest first. Missing without procfs, or once the leader
   * has exited, as in a pipeline whose first command finished.
   */
  readonly ancestorGroups?: readonly number[];
}

export interface ProgramStatusHost {
  readonly changed: (programs: readonly ProgramRecord[]) => void;
  readonly foregroundJob: () => ForegroundJob | undefined;
  readonly source: () => ReportSource;
  readonly agentEnded: (during: 'working' | 'blocked') => void;
  readonly reply: () => void;
}

/**
 * The Program Status Protocol records for one terminal, kept from the
 * program's own output. Working, blocked and idle records end with the program
 * that made them: when the terminal's process exits, a new shell prompt starts
 * (OSC 133;A), or the job that reported them loses the terminal to one it did
 * not start, as when an agent is killed before it can clear its records. A
 * child the reporter hands the terminal to, such as an editor in a process
 * group of its own, does not end them; a report from an unrelated job does.
 * A report is credited to the job that has the terminal when Disnodo parses
 * it, a few milliseconds after the program wrote it. Done and error records
 * stay until replaced, cleared or reset. When the dropped records are the
 * agent's, the host is told, and decides from the launch process, never from
 * output, whether the agent's job has ended.
 */
export class ProgramStatus {
  readonly #host: ProgramStatusHost;
  readonly #probes = new ProgramStatusProbes();
  #records: readonly ProgramRecord[] = [];
  /** The foreground job when the last report arrived, if any. */
  #reporter: ForegroundJob | undefined;
  #lastReply = -Infinity;
  #foregroundCheck: NodeJS.Timeout | undefined;
  #terminalExited = false;

  constructor(terminal: HeadlessTerminal, host: ProgramStatusHost) {
    this.#host = host;
    terminal.parser.registerOscHandler(7501, (body) => {
      const report = parseProgramReport(body);
      if (report && report.kind !== 'query') {
        // Without a job, the reporter has just exited and the shell has the terminal again.
        const job = host.foregroundJob();
        let records = this.#records;
        if (job !== undefined && this.#belongsToReporter(job) === false) {
          // An unrelated job reporting means the previous reporter is gone.
          records = this.#finished(records);
          this.#reporter = job;
        }
        const next = applyProgramReport(records, report, {
          source: host.source(),
          at: Date.now(),
          ...(job !== undefined && { reporter: job.name }),
        });
        // xterm parses a write later, so a report can arrive after the process that wrote it exited.
        this.#set(this.#terminalExited ? finishedRecords(next) : next);
      }
      return true;
    });
    terminal.parser.registerOscHandler(133, (body) => {
      if (body === 'A' || body.startsWith('A;')) this.programExited();
      return false;
    });
    terminal.parser.registerEscHandler({ final: 'c' }, () => {
      this.#set(withoutSource(this.#records, host.source()));
      return false;
    });
  }

  /** Answers support queries in raw output as soon as it arrives. */
  scan(chunk: string): void {
    if (this.#probes.scan(chunk) === 0) return;
    const now = performance.now();
    if (now - this.#lastReply < probeReplyIntervalMs) return;
    this.#lastReply = now;
    this.#host.reply();
  }

  /** The program that made the unfinished records is gone. */
  programExited(): void {
    this.#set(this.#finished(this.#records));
  }

  /** The terminal's own process is gone, and with it every program that could still be working. */
  terminalExited(): void {
    this.#terminalExited = true;
    this.programExited();
  }

  dispose(): void {
    clearInterval(this.#foregroundCheck);
  }

  #finished(records: readonly ProgramRecord[]): readonly ProgramRecord[] {
    const kept = finishedRecords(records);
    if (kept === records) return records;
    const during = unfinishedAgentState(records);
    if (during !== undefined) this.#host.agentEnded(during);
    return kept;
  }

  #set(records: readonly ProgramRecord[]): void {
    if (records === this.#records) return;
    this.#records = records;
    this.#host.changed(records);
    const unfinished = finishedRecords(records) !== records;
    const working = records.some((record) => record.state === 'working');
    if (unfinished && (this.#reporter !== undefined || working)) {
      this.#foregroundCheck ??= setInterval(() => {
        this.#check();
      }, foregroundCheckMs);
    } else if (!unfinished) {
      clearInterval(this.#foregroundCheck);
      this.#foregroundCheck = undefined;
      this.#reporter = undefined;
    }
  }

  #check(): void {
    if (this.#reporter !== undefined) {
      const job = this.#host.foregroundJob();
      if (job === undefined || this.#belongsToReporter(job) === false) this.programExited();
    }
  }

  /** Whether `job` is the reporter or runs under it; undefined when procfs cannot tell. */
  #belongsToReporter(job: ForegroundJob): boolean | undefined {
    const reporter = this.#reporter;
    if (reporter === undefined) return false;
    if (job.group === undefined || reporter.group === undefined) return job.name === reporter.name;
    if (job.group === reporter.group) return true;
    return job.ancestorGroups?.includes(reporter.group);
  }
}

/** Mouse report encodings: UTF-8, SGR, urxvt and SGR pixels. */
const mouseEncodings = new Set([1005, 1006, 1015, 1016]);

/**
 * Terminal state the serializer leaves out: how mouse reports are encoded and
 * how the cursor looks. Tracked from the program's own output, so a new
 * attachment behaves like the screen it replaces; without it, clicks in a
 * full-screen program arrive garbled after a renderer reload.
 */
class PrivateModes {
  #mouseEncoding: number | undefined;
  #cursorHidden = false;
  #cursorStyle = 0;

  constructor(terminal: HeadlessTerminal) {
    // Each handler returns false, so xterm still applies the sequence itself.
    terminal.parser.registerCsiHandler({ prefix: '?', final: 'h' }, (params) => {
      this.#setModes(params, true);
      return false;
    });
    terminal.parser.registerCsiHandler({ prefix: '?', final: 'l' }, (params) => {
      this.#setModes(params, false);
      return false;
    });
    terminal.parser.registerCsiHandler({ intermediates: ' ', final: 'q' }, (params) => {
      this.#cursorStyle = typeof params[0] === 'number' ? params[0] : 0;
      return false;
    });
    // RIS, a full reset.
    terminal.parser.registerEscHandler({ final: 'c' }, () => {
      this.#mouseEncoding = undefined;
      this.#cursorHidden = false;
      this.#cursorStyle = 0;
      return false;
    });
  }

  /** Escape sequences that restore this state on a fresh terminal. */
  serialize(): string {
    let sequences = '';
    if (this.#mouseEncoding !== undefined) sequences += `\x1b[?${this.#mouseEncoding}h`;
    if (this.#cursorHidden) sequences += '\x1b[?25l';
    if (this.#cursorStyle !== 0) sequences += `\x1b[${this.#cursorStyle} q`;
    return sequences;
  }

  #setModes(params: (number | number[])[], enabled: boolean): void {
    for (const mode of params) {
      if (mode === 25) {
        this.#cursorHidden = !enabled;
      } else if (typeof mode === 'number' && mouseEncodings.has(mode)) {
        if (enabled) this.#mouseEncoding = mode;
        else if (this.#mouseEncoding === mode) this.#mouseEncoding = undefined;
      }
    }
  }
}

/** The foreground process group of the terminal `pid` controls, if it can be read. */
function foregroundGroup(pid: number): number | undefined {
  const tpgid = processStat(pid)?.tpgid;
  return tpgid !== undefined && Number.isInteger(tpgid) && tpgid > 0 ? tpgid : undefined;
}

/**
 * The process groups of `leader`'s ancestors, nearest first, stopping below
 * `top`. Undefined when the leader cannot be read.
 */
function processGroupsAbove(leader: number, top: number): number[] | undefined {
  let stat = processStat(leader);
  if (stat === undefined) return undefined;
  const groups: number[] = [];
  // Bounded in case of a cycle through reused PIDs.
  for (let depth = 0; depth < 64; depth++) {
    if (stat.ppid === top || stat.ppid <= 1) break;
    stat = processStat(stat.ppid);
    if (stat === undefined) break;
    groups.push(stat.pgrp);
  }
  return groups;
}

/**
 * Text as a paste may carry it: line breaks as newlines, and no control character but tab
 * and newline. Pasted text can come from a page, a file name or another agent. Without ESC
 * it cannot close a bracketed paste early, and without the rest it cannot press keys the
 * developer never saw, such as Enter or Ctrl-U.
 */
export function pasteText(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
}

async function settlesWithin(promise: Promise<void>, timeoutMs: number): Promise<boolean> {
  return Promise.race([promise.then(() => true), delay(timeoutMs, false, { ref: false })]);
}

function basename(file: string): string {
  return file.split(/[\\/]/).pop() ?? file;
}
