import { execFile } from 'node:child_process';
import { childEnvironment } from '../process/environment';

export interface GitOptions {
  readonly cwd: string;
  /** Base environment; Disnodo's own and repository-redirecting variables are always removed. */
  readonly env?: NodeJS.ProcessEnv;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
}

/** Runs the native Git CLI and returns its standard output. Never prompts. */
export function git(args: readonly string[], options: GitOptions): Promise<string> {
  const env = { ...childEnvironment(options.env ?? process.env), GIT_TERMINAL_PROMPT: '0' };
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      [...args],
      {
        cwd: options.cwd,
        env,
        signal: options.signal,
        timeout: options.timeoutMs ?? 30_000,
        maxBuffer: 16 * 1024 * 1024,
        encoding: 'utf8',
      },
      (error, stdout, stderr) => {
        if (error)
          reject(new Error(`git ${args.join(' ')} failed: ${stderr.trim() || error.message}`));
        else resolve(stdout);
      },
    );
  });
}

/**
 * Creates a worktree for a new branch. Git refuses an existing path or
 * branch; nothing here forces past that.
 */
export async function addWorktree(
  repository: string,
  path: string,
  branch: string,
  options: Omit<GitOptions, 'cwd'> & { readonly base?: string } = {},
): Promise<void> {
  const invalid = new Error(`Invalid branch name: ${JSON.stringify(branch)}`);
  // Git passes the name to an internal `git branch` without "--", so a
  // leading "-" would act as an option there, e.g. -D deleting the base.
  if (branch.startsWith('-')) throw invalid;
  const run = (args: readonly string[]) => git(args, { ...options, cwd: repository });
  // Fails for an invalid name. --branch also expands "@{-1}", so only a
  // name that comes back unchanged passes.
  if ((await run(['check-ref-format', '--branch', branch])).trim() !== branch) throw invalid;
  await run(['worktree', 'add', '-b', branch, '--', path, options.base ?? 'HEAD']);
}
