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
import { TerminalSession, type HostedSession, type LaunchSpec } from './terminal-session';

export interface CreateTerminalOptions {
  /** Chosen by the caller when something must know the session before it starts. */
  readonly id?: TerminalSessionId | undefined;
  readonly workspaceId: WorkspaceId;
  readonly cwd: string;
  readonly size: TerminalSize;
  /** Defaults to the user's shell. */
  readonly command?: {
    readonly file: string;
    readonly args: readonly string[];
    /** The title until the program sets one. */
    readonly name?: string;
  };
  /** Credits reports to the agent only while its launch process has not replaced itself. */
  readonly agent?: AgentId;
  /** The agent's own session id, which resuming it after a quit asks for. */
  readonly resumeId?: string | undefined;
  /**
   * For an agent that picks its own id: finds it once the session has begun, among sessions
   * started `since`, other than those already `claimed`. Undefined until exactly one matches.
   */
  readonly findResumeId?: ResumeIdFinder | undefined;
  /** Text pasted and submitted once the program is ready for input. */
  readonly paste?: string | undefined;
  /** Replaces the host's base environment, e.g. with the login shell's. */
  readonly baseEnv?: NodeJS.ProcessEnv;
  /** Set last, over the variables Disnodo keeps from its children, such as its own. */
  readonly env?: Readonly<Record<string, string>>;
}

export type ResumeIdFinder = (query: {
  readonly since: number;
  readonly claimed: ReadonlySet<string>;
}) => string | undefined;

/** Starts a session's process, in this process or in the persistent runtime. */
export type SessionSpawner = (
  id: TerminalSessionId,
  spec: LaunchSpec,
  size: TerminalSize,
  onChange: () => void,
) => Promise<HostedSession>;

/** Runs the session in this process: it ends when the app does. */
export const spawnLocal: SessionSpawner = (id, spec, size, onChange) =>
  Promise.resolve(new TerminalSession(id, spec, size, onChange));

export interface TerminalHostOptions {
  /** Environment inherited by sessions, before terminal defaults are applied. */
  readonly baseEnv: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  /**
   * Holds what each session still owes the developer across runs. Sessions it
   * holds when the host starts are listed as past ones.
   */
  readonly keptSessions?: KeptSessionStore;
  /** Where a new session runs. Asked at each start, so a changed setting applies to the next. */
  readonly spawner?: () => SessionSpawner;
}

const identifyIntervalMs = 2_000;

/** Owns every terminal session for the lifetime of the runtime. */
export class TerminalHost {
  readonly #sessions = new Map<TerminalSessionId, HostedSession>();
  /** Ids being started, so a second start of the same id is refused before the first settles. */
  readonly #starting = new Set<TerminalSessionId>();
  readonly #past = new Map<TerminalSessionId, PastSessionInfo>();
  /** What the store holds for each live session, as `remainsSignature` reads it. */
  readonly #storedSignatures = new Map<TerminalSessionId, string>();
  /** Sessions whose agent's own id is still to be found, and when it was last looked for. */
  readonly #unidentified = new Map<
    TerminalSessionId,
    { readonly find: ResumeIdFinder; triedAt: number }
  >();
  readonly #listeners = new Set<() => void>();
  readonly #options: TerminalHostOptions;

  constructor(options: TerminalHostOptions) {
    this.#options = options;
    for (const session of options.keptSessions?.all() ?? []) this.#past.set(session.id, session);
  }

  async create(options: CreateTerminalOptions): Promise<TerminalSessionInfo> {
    if (!isDirectory(options.cwd)) throw new Error(`Not a directory: ${options.cwd}`);
    const id = options.id ?? (randomUUID() as TerminalSessionId);
    if (this.#sessions.has(id) || this.#past.has(id) || this.#starting.has(id)) {
      throw new Error(`Session ${id} exists`);
    }
    const command: NonNullable<CreateTerminalOptions['command']> =
      options.command ?? defaultShell(this.#options.baseEnv, this.#options.platform);
    const spawn = this.#options.spawner?.() ?? spawnLocal;
    this.#starting.add(id);
    let session: HostedSession;
    try {
      session = await spawn(
        id,
        {
          file: command.file,
          args: command.args,
          name: command.name,
          agent: options.agent,
          resumeId: options.resumeId,
          paste: options.paste,
          cwd: options.cwd,
          env: { ...terminalEnvironment(options.baseEnv ?? this.#options.baseEnv), ...options.env },
          workspaceId: options.workspaceId,
        },
        options.size,
        () => {
          this.#changed(id);
        },
      );
    } finally {
      this.#starting.delete(id);
    }
    this.#sessions.set(id, session);
    if (options.resumeId === undefined && options.findResumeId) {
      this.#unidentified.set(id, { find: options.findResumeId, triedAt: 0 });
    }
    this.#emitChange();
    return session.info;
  }

  get(id: TerminalSessionId): HostedSession | undefined {
    return this.#sessions.get(id);
  }

  /**
   * Takes in sessions that already run, such as those the persistent runtime kept while the app
   * was closed. `start` makes them, given what each must call when it changes. Each replaces the
   * record of it kept from the earlier run, if any.
   */
  adopt(start: (changed: (id: TerminalSessionId) => void) => readonly HostedSession[]): void {
    for (const session of start((id) => {
      this.#changed(id);
    })) {
      const { id } = session.info;
      // A session already here stays, unless it is one a lost connection to the runtime showed
      // as ended: the runtime may still hold it, and now hands it back.
      const here = this.#sessions.get(id);
      if (here && !(here.persistent && here.info.status.kind !== 'running')) continue;
      this.#past.delete(id);
      this.#sessions.set(id, session);
      const left = remainsOf(session.info);
      if (left) this.#storedSignatures.set(id, remainsSignature(left));
    }
    this.#emitChange();
  }

  /** Tells the host that the adopted or started session `id` changed. */
  #changed(id: TerminalSessionId): void {
    this.#identify(id);
    this.#keep(id);
    this.#emitChange();
  }

  /** The jobs running in the foreground of the sessions `which` picks, by name. */
  async runningJobs(
    which: (session: TerminalSessionInfo) => boolean = () => true,
  ): Promise<string[]> {
    const jobs = await Promise.all(
      [...this.#sessions.values()]
        .filter((session) => which(session.info))
        // A session whose runtime does not answer has no job to name; it must not stop a quit.
        .map((session) => session.foregroundJob().catch(() => undefined)),
    );
    return jobs.flatMap((job) => job ?? []);
  }

  /** Sessions from earlier runs first, then live ones. */
  list(): TerminalSessionInfo[] {
    return [...this.#past.values(), ...[...this.#sessions.values()].map((session) => session.info)];
  }

  /**
   * Names a live session, or returns it to its program's title when `name` is
   * empty. Where the session leaves a record, the name is stored at once, so
   * it holds even if the app ends without warning.
   */
  rename(id: TerminalSessionId, name: string): void {
    const session = this.#sessions.get(id);
    if (!session) return;
    session.rename(name);
    this.#keep(id, { evenIfUnchanged: true });
    this.#emitChange();
  }

  /**
   * Hangs up the session if it is still running, forgets it, and drops what it left. Resolves
   * once its process has exited, which a program that ignores the hangup may never do.
   */
  close(id: TerminalSessionId): Promise<void> {
    const session = this.#sessions.get(id);
    if (!session && !this.#past.has(id)) return Promise.resolve();
    this.#sessions.delete(id);
    this.#past.delete(id);
    this.#unidentified.delete(id);
    session?.dispose();
    this.#storedSignatures.delete(id);
    this.#write((store) => {
      store.delete(id);
    });
    this.#emitChange();
    return session?.ended ?? Promise.resolve();
  }

  /** Coarse invalidation: something about the session list changed. */
  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /**
   * Ends every session and resolves once their processes have exited, except, unless `stopAll`,
   * the persistent ones, which keep running for the next run of the app to adopt. The runtime
   * must not exit before then: a late exit notification would arrive after the JavaScript
   * environment is gone.
   */
  async shutdown({
    graceMs = 2_000,
    stopAll = true,
  }: { graceMs?: number; stopAll?: boolean } = {}): Promise<void> {
    // A change is announced late, and a title changes without a write, so
    // each session's remains are stored once more before hanging up.
    for (const id of this.#sessions.keys()) {
      this.#identify(id, { now: true });
      this.#keep(id, { evenIfUnchanged: true });
    }
    const sessions = [...this.#sessions.values()];
    // Forgotten before they end: an agent that clears its records when it is
    // hung up must not empty what was stored.
    this.#sessions.clear();
    this.#listeners.clear();
    await Promise.all(
      sessions
        .filter((session) => stopAll || !session.persistent)
        .map((session) => session.end(graceMs)),
    );
  }

  /**
   * Looks for the agent's own session id, at most every few seconds unless `now`, and keeps the
   * first one found for good: a session that appears later cannot take its place.
   */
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

  /**
   * Stores what the live session leaves. A change that leaves the same records
   * writes nothing, unless `evenIfUnchanged` asks for the rest to be current too.
   */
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

  /**
   * A failed write must not stop the terminal. It is logged and tried again on
   * the session's next change. Returns whether it succeeded.
   */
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

/**
 * Variables that identify the terminal Disnodo was started from. Programs
 * read them to detect their terminal: with an inherited TMUX, Claude Code
 * expects tmux and warns when Disnodo does not answer as tmux.
 */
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
  if (platform === 'win32') return { file: env['COMSPEC'] ?? 'powershell.exe', args: [] };
  const file = env['SHELL'] ?? (platform === 'darwin' ? '/bin/zsh' : '/bin/bash');
  // macOS terminals conventionally start login shells; GUI apps there do not
  // inherit the profile's environment otherwise.
  return { file, args: platform === 'darwin' ? ['-l'] : [] };
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}
