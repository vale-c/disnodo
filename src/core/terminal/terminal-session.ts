import { basename } from 'node:path';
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
import { exists, launchArguments, processStat, startedBy, stillLive } from '../process/inspect';
import { decideSource, type ForegroundJob, ProgramStatus } from './program-status';
import { programTitle } from './program-title';

export interface LaunchSpec {
  readonly file: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly workspaceId: WorkspaceId;
  readonly name?: string | undefined;
  readonly agent?: AgentId | undefined;
  readonly resumeId?: string | undefined;
  readonly paste?: string | undefined;
  /** A reopened session keeps its place and the name it was given. */
  readonly createdAt?: number | undefined;
  readonly givenName?: string | undefined;
}

const pasteQuietMs = 1_000;
const pasteGiveUpMs = 20_000;
const submitDelayMs = 120;
/** Between fork and exec a process still shows its parent's arguments. */
const launchCheckMs = 1_000;
const maxNameLength = 200;
const mirrorScrollback = 5_000;
const changeCoalesceMs = 50;

export interface TerminalSink {
  reset(snapshot: string): void;
  data(chunk: string): void;
  exit(exit: TerminalExit): void;
}

export interface TerminalAttachment {
  readonly ack: (chars: number) => void;
  readonly detach: () => void;
}

const characters = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

function clipped(text: string, limit: number): string {
  let kept = '';
  let count = 0;
  for (const { segment } of characters.segment(text)) {
    if (count++ === limit) break;
    kept += segment;
  }
  return kept;
}

interface Attached {
  readonly sink: TerminalSink;
  unacked: number;
  pending: string[] | undefined;
}

function clampSize(size: TerminalSize): TerminalSize {
  const clamp = (value: number, min: number, max: number) =>
    Math.min(max, Math.max(min, Math.floor(Number.isFinite(value) ? value : min)));
  return {
    cols: clamp(size.cols, terminalSizeLimits.minCols, terminalSizeLimits.maxCols),
    rows: clamp(size.rows, terminalSizeLimits.minRows, terminalSizeLimits.maxRows),
  };
}

/** One pty process plus a headless mirror of its screen, which survives consumers detaching. */
export class TerminalSession {
  readonly #pty: IPty;
  readonly #mirror: HeadlessTerminal;
  readonly #serializer = new SerializeAddon();
  readonly #privateModes: PrivateModes;
  readonly #programStatus: ProgramStatus;
  readonly #attached = new Set<Attached>();
  readonly #onChange: () => void;
  readonly #file: string;
  readonly #program: string;
  readonly #launchArgs: readonly string[];
  readonly #ended: Promise<void>;
  /** This process's, which a reopened session does not share with its first. */
  readonly #startedAt = Date.now();
  #programTitle: string;
  #givenName: string | undefined;
  #launchEnded = false;
  #launchWatch: NodeJS.Timeout | undefined;
  #info: TerminalSessionInfo;
  #lastOutput: number | undefined;
  #mirrorUnacked = 0;
  #pasteWatch: NodeJS.Timeout | undefined;
  #submitTimer: NodeJS.Timeout | undefined;
  #paused = false;
  #disposed = false;
  #notifyTimer: NodeJS.Timeout | undefined;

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
    this.#givenName = spec.givenName;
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
        if (!this.#launchEnded || this.#info.endedDuring !== undefined) return;
        this.#update({ endedDuring: during, endedAt: Date.now() });
      },
      reply: (text) => {
        this.#pty.write(text);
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
      title: this.#givenName ?? this.#program,
      cwd: spec.cwd,
      size,
      status: { kind: 'running', pid: this.#pty.pid },
      createdAt: spec.createdAt ?? this.#startedAt,
      startedAt: this.#startedAt,
      ...(this.#givenName !== undefined && { name: this.#givenName }),
      ...(spec.agent !== undefined && { agent: spec.agent }),
      ...(spec.resumeId !== undefined && { resumeId: spec.resumeId }),
      programs: [],
    };
    // A command the new shell `exec`s later could end with the launch arguments again.
    if (spec.agent !== undefined) {
      this.#launchWatch = setInterval(() => {
        this.#reportSource();
      }, launchCheckMs);
    }
    if (spec.paste) this.#pasteWhenSettled(spec.paste);

    // With no window attached, nobody else answers the program's terminal queries.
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
        // node-pty reports 0 or undefined when no signal ended it.
        this.#exited({ exitCode, signal: signal === undefined || signal === 0 ? null : signal });
        resolve();
      });
    });
  }

  get info(): TerminalSessionInfo {
    return this.#info;
  }

  /** Settles once the process has exited, even after dispose. */
  get ended(): Promise<void> {
    return this.#ended;
  }

  setResumeId(resumeId: string): void {
    this.#info = { ...this.#info, resumeId };
  }

  rename(name: string): void {
    this.#givenName = clipped(name.trim(), maxNameLength) || undefined;
    this.#update({ title: this.#givenName ?? this.#programTitle, name: this.#givenName });
  }

  foregroundJob(): Promise<string | undefined> {
    const job = this.#foreground();
    // macOS's bash 3.2 gives its -c command its own job, so the launched agent is the session's own program.
    const agentOwns =
      this.#info.agent !== undefined &&
      !this.#launchEnded &&
      (job?.group === undefined || processStat(job.group)?.ppid === this.#pty.pid);
    return Promise.resolve(agentOwns ? undefined : job?.name);
  }

  #foreground(): ForegroundJob | undefined {
    if (this.#info.status.kind !== 'running') return undefined;
    const name = this.#pty.process;
    if (!name) return undefined;
    const group = foregroundGroup(this.#pty.pid);
    // Without the group, compare names: argv[0] on Linux ("/bin/zsh", "-zsh"), the executable on macOS.
    if (group === undefined) {
      const ownProgram = [this.#file, this.#program, `-${this.#program}`].includes(name);
      return ownProgram ? undefined : { name: basename(name) };
    }
    if (group === this.#pty.pid) return undefined;
    const ancestorGroups = processGroupsAbove(group, this.#pty.pid);
    return { name: basename(name), group, ...(ancestorGroups && { ancestorGroups }) };
  }

  /** False when the launch arguments cannot be read: typing must never reach a shell on a guess. */
  async agentRunning(): Promise<boolean> {
    const young = this.#startedAt + launchCheckMs - Date.now();
    if (young > 0) await delay(young);
    return this.#agentStillRuns();
  }

  #agentStillRuns(): boolean {
    if (this.#disposed || this.#info.agent === undefined) return false;
    if (this.#info.status.kind !== 'running') return false;
    return this.#reportSource() === 'agent';
  }

  #endLaunch(): void {
    this.#launchEnded = true;
    clearInterval(this.#launchWatch);
    this.#launchWatch = undefined;
  }

  #reportSource(): ReportSource {
    if (this.#info.agent === undefined || this.#launchEnded) return 'unverified';
    const read = launchArguments(this.#pty.pid);
    const source = decideSource(this.#launchArgs, read);
    // A failed read settles nothing: the next one decides.
    if (source === 'unverified' && read !== 'unreadable') this.#endLaunch();
    return source;
  }

  write(data: string | Buffer): void {
    if (this.#info.status.kind === 'running') this.#pty.write(data);
  }

  screenText(count: number): Promise<string> {
    const buffer = this.#mirror.buffer.active;
    const text = (row: number) => buffer.getLine(row)?.translateToString(true) ?? '';
    let end = buffer.length;
    while (end > 0 && text(end - 1).trim() === '') end--;
    const lines: string[] = [];
    for (let row = Math.max(0, end - count); row < end; row++) lines.push(text(row));
    return Promise.resolve(lines.join('\n'));
  }

  /** Once the agent exits its terminal is a shell, which would run the text as commands. */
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
    // By the time Enter goes, the agent may have ended.
    this.#submitLater(() => this.#agentStillRuns());
    return { sent: true };
  }

  paste(text: string, submit: boolean): void {
    const plain = pasteText(text);
    // Unbracketed, a newline would submit early; a carriage return is what Enter sends.
    this.write(
      this.#mirror.modes.bracketedPasteMode
        ? `\x1b[200~${plain}\x1b[201~`
        : plain.replace(/\r?\n/g, '\r'),
    );
    if (submit) this.#submitLater(() => true);
  }

  #submitLater(allowed: () => boolean): void {
    clearTimeout(this.#submitTimer);
    this.#submitTimer = setTimeout(() => {
      if (allowed()) this.write('\r');
    }, submitDelayMs);
  }

  resize(requested: TerminalSize): void {
    const size = clampSize(requested);
    if (size.cols === this.#info.size.cols && size.rows === this.#info.size.rows) return;
    if (this.#info.status.kind === 'running') this.#pty.resize(size.cols, size.rows);
    this.#mirror.resize(size.cols, size.rows);
    this.#update({ size });
  }

  kill(signal = 'SIGHUP'): void {
    if (this.#info.status.kind === 'running') this.#pty.kill(signal);
  }

  attach(sink: TerminalSink): TerminalAttachment {
    const attached: Attached = { sink, unacked: 0, pending: [] };
    this.#attached.add(attached);
    // Everything written before this marker is in the snapshot; everything after is buffered.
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
   * Hangs up the shell and ends everything it started, even after the shell itself exited; by force
   * after `graceMs`. False when something outlived even that, such as a process run as root.
   */
  async end(graceMs: number): Promise<boolean> {
    const shell = this.#pty.pid;
    // A gone shell's pid may be another process's by now, though never while its jobs still live.
    const found = () =>
      this.#running() || !exists(shell) ? startedBy(shell).filter((pid) => pid !== shell) : [];
    const ending = new Set<number>();
    // Before the hangup: an agent that dies orphans the commands it ran in sessions of their own.
    const terminate = () => {
      for (const pid of found()) {
        if (ending.has(pid)) continue;
        ending.add(pid);
        signal([pid], 'SIGTERM');
      }
    };
    terminate();
    if (this.#running()) this.#pty.kill('SIGHUP');
    const deadline = Date.now() + graceMs;
    const left = () => this.#running() || stillLive([...ending]).length > 0;
    while (left() && Date.now() < deadline) {
      await delay(50);
      // And whatever was forked since.
      terminate();
    }
    if (left()) {
      if (this.#running()) this.#pty.kill('SIGKILL');
      signal([...ending, ...found()], 'SIGKILL');
      await settlesWithin(this.#ended, 1_000);
    }
    this.dispose();
    return !left();
  }

  #running(): boolean {
    return this.#info.status.kind === 'running';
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
    // Before any consumer sees the chunk, so the reply wins the race (see ProgramStatusProbes).
    this.#programStatus.scan(chunk);
    this.#mirrorUnacked += chunk.length;
    this.#mirror.write(chunk, () => {
      this.#mirrorUnacked -= chunk.length;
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
      } else if (this.#lastOutput !== undefined && now - this.#lastOutput >= pasteQuietMs) {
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
    let backlog = this.#mirrorUnacked;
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
    this.#notifyTimer ??= setTimeout(() => {
      this.#notifyTimer = undefined;
      this.#onChange();
    }, changeCoalesceMs);
  }
}

/** UTF-8, SGR, urxvt and SGR pixels. */
const mouseEncodings = new Set([1005, 1006, 1015, 1016]);

/** What the serializer leaves out; without it, clicks in a full-screen program arrive garbled after a reload. */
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
    terminal.parser.registerEscHandler({ final: 'c' }, () => {
      this.#mouseEncoding = undefined;
      this.#cursorHidden = false;
      this.#cursorStyle = 0;
      return false;
    });
  }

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

function foregroundGroup(pid: number): number | undefined {
  const tpgid = processStat(pid)?.tpgid;
  return tpgid !== undefined && Number.isInteger(tpgid) && tpgid > 0 ? tpgid : undefined;
}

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

/** Without ESC or control keys, pasted text from a page or another agent cannot end a bracketed paste or press keys. */
function pasteText(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
}

function signal(pids: readonly number[], name: NodeJS.Signals): void {
  for (const pid of pids) {
    try {
      process.kill(pid, name);
    } catch {
      // Gone already.
    }
  }
}

async function settlesWithin(promise: Promise<void>, timeoutMs: number): Promise<boolean> {
  return Promise.race([promise.then(() => true), delay(timeoutMs, false, { ref: false })]);
}
