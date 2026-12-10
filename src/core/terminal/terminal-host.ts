import { randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import type { TerminalSessionId, TerminalSessionInfo, TerminalSize } from '@shared/terminal';
import type { WorkspaceId } from '@shared/workspace';
import type { AgentId } from '@shared/agents';
import { childEnvironment } from '../process/environment';
import {
  remainsOf,
  remainsSignature,
  type KeptSessionStore,
  type PastSessionInfo,
} from './kept-sessions';
import { TerminalSession } from './terminal-session';

export interface CreateTerminalOptions {
  readonly id?: TerminalSessionId | undefined;
  readonly workspaceId: WorkspaceId;
  readonly cwd: string;
  readonly size: TerminalSize;
  readonly command?: {
    readonly file: string;
    readonly args: readonly string[];
    readonly name?: string;
  };
  readonly agent?: AgentId;
  readonly resumeId?: string | undefined;
  /** Undefined until exactly one unclaimed session started `since` matches. */
  readonly findResumeId?: ResumeIdFinder | undefined;
  readonly paste?: string | undefined;
  readonly createdAt?: number | undefined;
  readonly givenName?: string | undefined;
  readonly baseEnv?: NodeJS.ProcessEnv;
  readonly env?: Readonly<Record<string, string>>;
}

export type ResumeIdFinder = (query: {
  readonly since: number;
  readonly claimed: ReadonlySet<string>;
}) => string | undefined;

export interface TerminalHostOptions {
  readonly baseEnv: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  readonly keptSessions?: KeptSessionStore;
}

const identifyIntervalMs = 2_000;
/** How long a closed or quitting session has to end by itself before it is killed. */
const closeGraceMs = 2_000;

export class TerminalHost {
  readonly #sessions = new Map<TerminalSessionId, TerminalSession>();
  readonly #past = new Map<TerminalSessionId, PastSessionInfo>();
  readonly #storedSignatures = new Map<TerminalSessionId, string>();
  readonly #unidentified = new Map<
    TerminalSessionId,
    { readonly find: ResumeIdFinder; triedAt: number }
  >();
  readonly #listeners = new Set<() => void>();
  readonly #ending = new Set<Promise<boolean>>();
  readonly #options: TerminalHostOptions;
  /** Once quitting starts, nothing new starts. */
  #shutDown = false;

  constructor(options: TerminalHostOptions) {
    this.#options = options;
    for (const session of options.keptSessions?.all() ?? []) this.#past.set(session.id, session);
  }

  create(options: CreateTerminalOptions): TerminalSessionInfo {
    if (this.#shutDown) throw new Error('Disnodo is quitting.');
    if (!isDirectory(options.cwd)) throw new Error(`Not a directory: ${options.cwd}`);
    const id = options.id ?? (randomUUID() as TerminalSessionId);
    if (this.#sessions.has(id) || this.#past.has(id)) {
      throw new Error(`Session ${id} exists`);
    }
    const command: NonNullable<CreateTerminalOptions['command']> =
      options.command ?? defaultShell(this.#options.baseEnv, this.#options.platform);
    const session = new TerminalSession(
      id,
      {
        file: command.file,
        args: command.args,
        name: command.name,
        agent: options.agent,
        resumeId: options.resumeId,
        paste: options.paste,
        createdAt: options.createdAt,
        givenName: options.givenName,
        cwd: options.cwd,
        env: { ...terminalEnvironment(options.baseEnv ?? this.#options.baseEnv), ...options.env },
        workspaceId: options.workspaceId,
      },
      options.size,
      () => {
        this.#changed(id);
      },
    );
    this.#sessions.set(id, session);
    if (options.resumeId === undefined && options.findResumeId) {
      this.#unidentified.set(id, { find: options.findResumeId, triedAt: 0 });
    }
    this.#emitChange();
    return session.info;
  }

  get(id: TerminalSessionId): TerminalSession | undefined {
    return this.#sessions.get(id);
  }

  #changed(id: TerminalSessionId): void {
    this.#identify(id);
    this.#keep(id);
    this.#emitChange();
  }

  async runningJobs(
    which: (session: TerminalSessionInfo) => boolean = () => true,
  ): Promise<string[]> {
    const jobs = await Promise.all(
      [...this.#sessions.values()]
        .filter((session) => which(session.info))
        .map((session) => session.foregroundJob().catch(() => undefined)),
    );
    return jobs.flatMap((job) => job ?? []);
  }

  /** In the order they were first created, whether they run now or ran before. */
  list(): TerminalSessionInfo[] {
    return [
      ...this.#past.values(),
      ...[...this.#sessions.values()].map((session) => session.info),
    ].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  }

  /** A session that no longer runs starts again under its id, in its place and with its name. */
  async reopen(
    id: TerminalSessionId,
    options: CreateTerminalOptions,
  ): Promise<TerminalSessionInfo> {
    const live = this.#sessions.get(id);
    const before = live?.info ?? this.#past.get(id);
    if (!before || before.status.kind === 'running') {
      throw new Error('That session is running or gone.');
    }
    // What its last process left behind ends first; the session stays listed, and closable, meanwhile.
    if (live) await this.#end(live, closeGraceMs);
    if (live ? this.#sessions.get(id) !== live : !this.#past.has(id)) {
      throw new Error('That session was closed.');
    }
    const kept = live ? remainsOf(live.info) : this.#past.get(id);
    this.#sessions.delete(id);
    this.#past.delete(id);
    try {
      return this.create({ ...options, id, createdAt: before.createdAt, givenName: before.name });
    } catch (error) {
      if (kept) this.#past.set(id, kept);
      this.#emitChange();
      throw error;
    }
  }

  /** Stored at once, so the name holds if the app ends without warning. */
  rename(id: TerminalSessionId, name: string): void {
    const session = this.#sessions.get(id);
    if (!session) return;
    session.rename(name);
    this.#keep(id, { evenIfUnchanged: true });
    this.#emitChange();
  }

  /** Ends its process as quitting does: what it leaves stays listed, to reopen. */
  endKeeping(id: TerminalSessionId): Promise<boolean> {
    const session = this.#sessions.get(id);
    if (!session) return Promise.resolve(true);
    this.#identify(id, { now: true });
    this.#keep(id, { evenIfUnchanged: true });
    // Taken first: an agent that clears its records on hangup must not empty what is kept.
    const left = remainsOf(session.info);
    this.#sessions.delete(id);
    this.#unidentified.delete(id);
    if (left) this.#past.set(id, left);
    this.#emitChange();
    return this.#end(session, closeGraceMs);
  }

  /** True once everything the session started has ended; see `TerminalSession.end`. */
  close(id: TerminalSessionId): Promise<boolean> {
    const session = this.#sessions.get(id);
    if (!session && !this.#past.has(id)) return Promise.resolve(true);
    this.#sessions.delete(id);
    this.#past.delete(id);
    this.#unidentified.delete(id);
    const ended = session ? this.#end(session, closeGraceMs) : Promise.resolve(true);
    this.#storedSignatures.delete(id);
    this.#write((store) => {
      store.delete(id);
    });
    this.#emitChange();
    return ended;
  }

  /** Tracked, so a quit right after a close still waits for it. */
  #end(session: TerminalSession, graceMs: number): Promise<boolean> {
    const ended = session.end(graceMs);
    this.#ending.add(ended);
    void ended.finally(() => this.#ending.delete(ended));
    return ended;
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  async shutdown({ graceMs = closeGraceMs }: { graceMs?: number } = {}): Promise<void> {
    this.#shutDown = true;
    // A title changes without a write.
    for (const id of this.#sessions.keys()) {
      this.#identify(id, { now: true });
      this.#keep(id, { evenIfUnchanged: true });
    }
    const sessions = [...this.#sessions.values()];
    // Forgotten first: an agent that clears its records on hangup must not empty what was stored.
    this.#sessions.clear();
    this.#listeners.clear();
    await Promise.all([...sessions.map((session) => this.#end(session, graceMs)), ...this.#ending]);
  }

  /** The first id found is kept for good. */
  #identify(id: TerminalSessionId, { now = false } = {}): void {
    const pending = this.#unidentified.get(id);
    const session = this.#sessions.get(id);
    if (!pending || !session) return;
    if (!now && Date.now() - pending.triedAt < identifyIntervalMs) return;
    pending.triedAt = Date.now();
    const claimed = new Set(
      this.list().flatMap((other) => (other.id === id ? [] : (other.resumeId ?? []))),
    );
    let found: string | undefined;
    try {
      found = pending.find({ since: session.info.createdAt, claimed });
    } catch (error) {
      console.error('[sessions] looking for an agent session id failed', error);
    }
    if (found === undefined) return;
    session.setResumeId(found);
    this.#unidentified.delete(id);
  }

  #keep(id: TerminalSessionId, { evenIfUnchanged = false } = {}): void {
    const session = this.#sessions.get(id);
    if (!session) return;
    const left = remainsOf(session.info);
    const signature = left && remainsSignature(left);
    const unchanged = this.#storedSignatures.get(id) === signature;
    if (unchanged && !(evenIfUnchanged && left)) return;
    const written = this.#write((store) => {
      if (left) store.put(left);
      else store.delete(id);
    });
    if (!written) return;
    if (signature === undefined) this.#storedSignatures.delete(id);
    else this.#storedSignatures.set(id, signature);
  }

  /** A failed write must not stop the terminal: it is logged and retried on the next change. */
  #write(write: (store: KeptSessionStore) => void): boolean {
    const store = this.#options.keptSessions;
    if (!store) return false;
    try {
      write(store);
      return true;
    } catch (error) {
      console.error('[sessions] keeping a session failed', error);
      return false;
    }
  }

  #emitChange(): void {
    for (const listener of this.#listeners) listener();
  }
}

/** With an inherited TMUX, Claude Code expects tmux and warns. */
const parentTerminalVariables = new Set([
  'TMUX',
  'TMUX_PANE',
  'STY',
  'ZELLIJ',
  'ZELLIJ_PANE_ID',
  'ZELLIJ_SESSION_NAME',
  'TERM_PROGRAM_VERSION',
  'TERM_SESSION_ID',
  'LC_TERMINAL',
  'LC_TERMINAL_VERSION',
  'TERMINAL_EMULATOR',
  'COLORFGBG',
  'WINDOWID',
  'VTE_VERSION',
  'WT_SESSION',
  'WT_PROFILE_ID',
  'ConEmuPID',
  'ConEmuBuild',
  'GNOME_TERMINAL_SCREEN',
  'GNOME_TERMINAL_SERVICE',
  'TERMINATOR_UUID',
  'ITERM_SESSION_ID',
  'ITERM_PROFILE',
  'KITTY_PID',
  'KITTY_WINDOW_ID',
  'KITTY_LISTEN_ON',
  'KITTY_INSTALLATION_DIR',
  'WEZTERM_EXECUTABLE',
  'WEZTERM_EXECUTABLE_DIR',
  'WEZTERM_PANE',
  'WEZTERM_UNIX_SOCKET',
  'WEZTERM_VERSION',
  'GHOSTTY_RESOURCES_DIR',
  'GHOSTTY_SHELL_FEATURES',
  'KONSOLE_VERSION',
  'KONSOLE_DBUS_SERVICE',
  'KONSOLE_DBUS_SESSION',
  'KONSOLE_DBUS_WINDOW',
  'ALACRITTY_LOG',
  'ALACRITTY_SOCKET',
  'ALACRITTY_WINDOW_ID',
]);

export function terminalEnvironment(base: NodeJS.ProcessEnv): Record<string, string> {
  const env = Object.fromEntries(
    Object.entries(childEnvironment(base)).filter(([key]) => !parentTerminalVariables.has(key)),
  );
  env['TERM'] = 'xterm-256color';
  env['COLORTERM'] = 'truecolor';
  env['TERM_PROGRAM'] = 'disnodo';
  env['LANG'] ??= 'en_US.UTF-8';
  return env;
}

export function defaultShell(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
): { file: string; args: string[] } {
  const file = env['SHELL'] ?? (platform === 'darwin' ? '/bin/zsh' : '/bin/bash');
  // GUI apps on macOS do not inherit the profile's environment otherwise.
  return { file, args: platform === 'darwin' ? ['-l'] : [] };
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}
