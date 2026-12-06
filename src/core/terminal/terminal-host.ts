import { randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import type { TerminalSessionId, TerminalSessionInfo, TerminalSize } from '@shared/terminal';
import { TerminalSession } from './terminal-session';

export interface CreateTerminalOptions {
  readonly cwd: string;
  readonly size: TerminalSize;
  /** Defaults to the user's login shell. */
  readonly command?: { readonly file: string; readonly args: readonly string[] };
  /** Variables added to the session environment. */
  readonly env?: Readonly<Record<string, string>>;
}

export interface TerminalHostOptions {
  /** Environment inherited by sessions, before terminal defaults are applied. */
  readonly baseEnv: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
}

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
    const command = options.command ?? defaultShell(this.#options.baseEnv, this.#options.platform);
    const session = new TerminalSession(
      id,
      {
        file: command.file,
        args: command.args,
        cwd: options.cwd,
        env: { ...terminalEnvironment(this.#options.baseEnv), ...options.env },
      },
      options.size,
      () => {
        this.#emitChange();
      },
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

/** Variables that describe the host app's own runtime and must not leak into user shells. */
const hostOnlyVariable =
  /^(ELECTRON_|NODE_ENV_ELECTRON_VITE$|DISNODO_USER_DATA_DIR$|CHROME_DESKTOP$)/;

export function terminalEnvironment(base: NodeJS.ProcessEnv): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(base)) {
    if (value !== undefined && !hostOnlyVariable.test(key)) env[key] = value;
  }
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
