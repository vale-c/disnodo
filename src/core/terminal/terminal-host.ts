import { randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import type { TerminalSessionId, TerminalSessionInfo, TerminalSize } from '@shared/terminal';
import type { AgentId, WorkspaceId } from '@shared/workspace';
import { childEnvironment } from '../process/environment';
import { TerminalSession } from './terminal-session';

export interface CreateTerminalOptions {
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
  /**
   * The agent `command` starts. Reports are credited to it only while the
   * process spawned for `command` has not replaced itself.
   */
  readonly agent?: AgentId;
  /** Replaces the host's base environment, e.g. with the login shell's. */
  readonly baseEnv?: NodeJS.ProcessEnv;
}

export interface TerminalHostOptions {
  /** Environment inherited by sessions, before terminal defaults are applied. */
  readonly baseEnv: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  /** How long a working program may print nothing before the session reports it quiet. */
  readonly quietAfterMs?: number;
}

/** A long silence from a program that says it is working: two minutes. */
export const defaultQuietAfterMs = 120_000;

/** Owns every terminal session for the lifetime of the runtime. */
export class TerminalHost {
  readonly #sessions = new Map<TerminalSessionId, TerminalSession>();
  readonly #listeners = new Set<() => void>();
  readonly #options: TerminalHostOptions;

  constructor(options: TerminalHostOptions) {
    this.#options = options;
  }

  create(options: CreateTerminalOptions): TerminalSessionInfo {
    if (!isDirectory(options.cwd)) throw new Error(`Not a directory: ${options.cwd}`);
    const id = randomUUID() as TerminalSessionId;
    const command: NonNullable<CreateTerminalOptions['command']> =
      options.command ?? defaultShell(this.#options.baseEnv, this.#options.platform);
    const session = new TerminalSession(
      id,
      {
        file: command.file,
        args: command.args,
        name: command.name,
        agent: options.agent,
        cwd: options.cwd,
        env: terminalEnvironment(options.baseEnv ?? this.#options.baseEnv),
        workspaceId: options.workspaceId,
      },
      options.size,
      () => {
        this.#emitChange();
      },
      this.#options.quietAfterMs ?? defaultQuietAfterMs,
    );
    this.#sessions.set(id, session);
    this.#emitChange();
    return session.info;
  }

  get(id: TerminalSessionId): TerminalSession | undefined {
    return this.#sessions.get(id);
  }

  /** The jobs running in the foreground of every session, by name. */
  foregroundJobs(): string[] {
    return [...this.#sessions.values()].flatMap((session) => session.foregroundJob ?? []);
  }

  list(): TerminalSessionInfo[] {
    return [...this.#sessions.values()].map((session) => session.info);
  }

  /** Hangs up the session if it is still running and forgets it. */
  close(id: TerminalSessionId): void {
    const session = this.#sessions.get(id);
    if (!session) return;
    this.#sessions.delete(id);
    session.dispose();
    this.#emitChange();
  }

  /** Coarse invalidation: something about the session list changed. */
  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /**
   * Ends every session and resolves once their processes have exited. The
   * runtime must not exit before then: a late exit notification would arrive
   * after the JavaScript environment is gone.
   */
  async shutdown({ graceMs = 2_000 }: { graceMs?: number } = {}): Promise<void> {
    const sessions = [...this.#sessions.values()];
    this.#sessions.clear();
    this.#listeners.clear();
    await Promise.all(sessions.map((session) => session.end(graceMs)));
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
