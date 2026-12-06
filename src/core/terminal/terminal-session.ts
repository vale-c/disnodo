import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { SerializeAddon } from '@xterm/addon-serialize';
import { Terminal as HeadlessTerminal } from '@xterm/headless';
import { spawn, type IPty } from 'node-pty';
import {
  flowHighWatermark,
  flowLowWatermark,
  terminalSizeLimits,
  type TerminalExit,
  type TerminalSessionId,
  type TerminalSessionInfo,
  type TerminalSize,
  type TerminalStatus,
} from '@shared/terminal';

export interface LaunchSpec {
  readonly file: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
}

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

/** Scrollback kept by the runtime mirror and replayed on reattach. */
const mirrorScrollback = 5_000;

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
export class TerminalSession {
  readonly #pty: IPty;
  readonly #mirror: HeadlessTerminal;
  readonly #serializer = new SerializeAddon();
  readonly #privateModes: PrivateModes;
  readonly #mirrorConsumer: Consumer = { unacked: 0 };
  readonly #attached = new Set<Attached>();
  readonly #onChange: () => void;
  readonly #file: string;
  readonly #program: string;
  #info: TerminalSessionInfo;
  #paused = false;
  #disposed = false;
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
    this.#program = basename(spec.file);
    this.#mirror = new HeadlessTerminal({
      cols: size.cols,
      rows: size.rows,
      scrollback: mirrorScrollback,
      allowProposedApi: true,
    });
    this.#mirror.loadAddon(this.#serializer);
    this.#privateModes = new PrivateModes(this.#mirror);
    this.#pty = spawn(spec.file, [...spec.args], {
      name: spec.env['TERM'] ?? 'xterm-256color',
      cols: size.cols,
      rows: size.rows,
      cwd: spec.cwd,
      env: { ...spec.env },
    });
    this.#info = {
      id,
      title: this.#program,
      cwd: spec.cwd,
      size,
      status: { kind: 'running', pid: this.#pty.pid },
      createdAt: Date.now(),
    };

    this.#mirror.onTitleChange((title) => {
      this.#update({ title: title.trim() || this.#program });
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
   * The foreground job's name while something other than the session's own
   * program runs in it, e.g. "vim" inside a shell. Closing would end it.
   */
  get foregroundJob(): string | undefined {
    if (this.#info.status.kind !== 'running') return undefined;
    const name = this.#pty.process;
    if (!name) return undefined;
    const group = foregroundGroup(this.#pty.pid);
    // Without procfs, compare names: argv[0] on Linux ("/bin/zsh", "-zsh"), the executable on macOS.
    const ownProgram =
      group === undefined
        ? [this.#file, this.#program, `-${this.#program}`].includes(name)
        : group === this.#pty.pid;
    return ownProgram ? undefined : basename(name);
  }

  /** Text is sent as UTF-8; a buffer is sent as-is. */
  write(data: string | Buffer): void {
    if (this.#info.status.kind === 'running') this.#pty.write(data);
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
    this.#attached.clear();
    this.#mirror.dispose();
  }

  #receive(chunk: string): void {
    if (this.#disposed) return;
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

  #exited(exit: TerminalExit): void {
    if (this.#disposed) return;
    this.#update({ status: { kind: 'exited', ...exit } satisfies TerminalStatus });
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
    this.#onChange();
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

/**
 * The foreground process group of the terminal `pid` controls (Linux procfs),
 * or undefined where procfs is unavailable.
 */
function foregroundGroup(pid: number): number | undefined {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    // Fields after the parenthesized command: state ppid pgrp session tty_nr tpgid ...
    const tpgid = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[5]);
    return Number.isInteger(tpgid) && tpgid > 0 ? tpgid : undefined;
  } catch {
    return undefined;
  }
}

async function settlesWithin(promise: Promise<void>, timeoutMs: number): Promise<boolean> {
  return Promise.race([promise.then(() => true), delay(timeoutMs, false, { ref: false })]);
}

function basename(file: string): string {
  return file.split(/[\\/]/).pop() ?? file;
}
