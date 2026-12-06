import { spawn } from 'node:child_process';
import { lstat, realpath, rm } from 'node:fs/promises';
import { resolve as resolvePath } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { childEnvironment } from '../process/environment';

export interface GitOptions {
  readonly cwd: string;
  /** Base environment; Disnodo's own and repository-redirecting variables are always removed. */
  readonly env?: NodeJS.ProcessEnv;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
}

/** Characters of standard output accepted; a run that writes more fails. */
const outputLimit = 16 * 1024 * 1024;
/** Characters of standard error kept for the failure message. */
const errorLimit = 64 * 1024;

/**
 * Runs the native Git CLI and returns its standard output. Never prompts.
 * Git gets a process group of its own: a run that times out or is cancelled
 * ends the whole group, hooks and filters included, and settles only once
 * the group is empty.
 */
export function git(args: readonly string[], options: GitOptions): Promise<string> {
  const env = { ...childEnvironment(options.env ?? process.env), GIT_TERMINAL_PROMPT: '0' };
  const timeoutMs = options.timeoutMs ?? 30_000;
  const command = `git ${args.join(' ')}`;
  return new Promise((resolve, reject) => {
    const child = spawn('git', [...args], {
      cwd: options.cwd,
      env,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    // `ended` settles with endGroup's failure, if any, so it never rejects unobserved.
    let interrupted: { reason: string; ended: Promise<Error | undefined> } | undefined;
    const interrupt = (reason: string) => {
      interrupted ??= {
        reason,
        ended: endGroup(child.pid)
          .then(
            () => undefined,
            (error: unknown) => (error instanceof Error ? error : new Error(String(error))),
          )
          // Closing the pipes lets 'close' fire even if an escaped process holds them.
          .finally(() => {
            child.stdout.destroy();
            child.stderr.destroy();
          }),
      };
    };
    const timer = setTimeout(() => {
      interrupt(`timed out after ${timeoutMs} ms`);
    }, timeoutMs);
    const cancel = () => {
      interrupt('was cancelled');
    };
    options.signal?.addEventListener('abort', cancel, { once: true });
    if (options.signal?.aborted) cancel();

    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk;
      if (stdout.length > outputLimit) interrupt('wrote more than 16 MiB of output');
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-errorLimit);
    });
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(new Error(`${command} could not start`, { cause: error }));
    });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', cancel);
      if (interrupted) {
        const { reason, ended } = interrupted;
        void ended.then((failure) => {
          reject(failure ?? new Error(`${command} ${reason}`));
        });
      } else if (code === 0) {
        resolve(stdout);
      } else {
        const status = signal ? `killed by ${signal}` : `exit code ${String(code)}`;
        reject(new Error(`${command} failed: ${stderr.trim() || status}`));
      }
    });
  });
}

/** Ends every process in `group`, TERM first and KILL after a grace period; resolves once it is empty. */
async function endGroup(group: number | undefined): Promise<void> {
  if (group === undefined) return;
  for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
    if (!signalGroup(group, signal)) return;
    const deadline = Date.now() + 2_000;
    while (Date.now() < deadline) {
      await delay(25);
      if (!signalGroup(group, 0)) return;
    }
  }
  throw new Error(`Git's process group ${String(group)} survived SIGKILL`);
}

/** Signals a process group; false once it no longer exists. */
function signalGroup(group: number, signal: NodeJS.Signals | 0): boolean {
  try {
    process.kill(-group, signal);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
    return false;
  }
}

/**
 * Creates a worktree for a new branch. An existing path or branch is refused,
 * never forced. If the attempt fails, times out or is cancelled, the
 * directory, worktree registration and branch it created are removed so it
 * can be retried; nothing that existed before is touched.
 */
export async function addWorktree(
  repository: string,
  path: string,
  branch: string,
  options: Omit<GitOptions, 'cwd'> & { readonly base?: string } = {},
): Promise<void> {
  const { base = 'HEAD', ...gitOptions } = options;
  const invalid = new Error(`Invalid branch name: ${JSON.stringify(branch)}`);
  // Git passes the name to an internal `git branch` without "--", so a
  // leading "-" would act as an option there, e.g. -D deleting the base.
  if (branch.startsWith('-')) throw invalid;
  const run = (args: readonly string[]) => git(args, { ...gitOptions, cwd: repository });
  // Fails for an invalid name. --branch also expands "@{-1}", so only a
  // name that comes back unchanged passes.
  if ((await run(['check-ref-format', '--branch', branch])).trim() !== branch) throw invalid;

  const target = resolvePath(repository, path);
  const ref = `refs/heads/${branch}`;
  if (await exists(target)) throw new Error(`${target} already exists`);
  if ((await run(['for-each-ref', '--format=%(refname)', ref])).trim() !== '') {
    throw new Error(`A branch named ${branch} already exists`);
  }
  const baseCommit = (
    await run(['rev-parse', '--verify', '--end-of-options', `${base}^{commit}`])
  ).trim();

  try {
    await run(['worktree', 'add', '-b', branch, '--', target, base]);
  } catch (error) {
    try {
      await removeCreated(repository, target, ref, baseCommit, gitOptions.env);
    } catch (undoError) {
      throw new AggregateError(
        [error, undoError],
        `${String(error)}; removing what it created failed: ${String(undoError)}`,
        { cause: undoError },
      );
    }
    throw error;
  }
}

/** Removes what a failed `addWorktree` created, after the caller's signal or deadline. */
async function removeCreated(
  repository: string,
  target: string,
  ref: string,
  baseCommit: string,
  env: NodeJS.ProcessEnv | undefined,
): Promise<void> {
  const undo = (args: readonly string[]) =>
    git(args, { cwd: repository, ...(env === undefined ? {} : { env }) });
  if (await exists(target)) {
    // Git records the real path; once the directory is gone it can no longer be resolved.
    const worktree = await realpath(target);
    await rm(target, { recursive: true, force: true });
    const registered = (await undo(['worktree', 'list', '--porcelain', '-z'])).split('\0');
    // A locked registration makes this fail rather than be forced away.
    if (registered.includes(`worktree ${worktree}`))
      await undo(['worktree', 'remove', '--', worktree]);
  }
  // Deleted only while it still points where it was created, so no commit is lost.
  if ((await undo(['for-each-ref', '--format=%(objectname)', ref])).trim() === baseCommit) {
    await undo(['update-ref', '-d', ref, baseCommit]);
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}
