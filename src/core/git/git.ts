import { spawn } from 'node:child_process';
import { mkdir, realpath, rmdir } from 'node:fs/promises';
import { basename, dirname, join, resolve as resolvePath } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { childEnvironment } from '../process/environment';

export interface GitOptions {
  readonly cwd: string;
  /** Base environment; Disnodo's own and repository-redirecting variables are always removed. */
  readonly env?: NodeJS.ProcessEnv;
  readonly timeoutMs?: number;
  /** Exit codes besides 0 that mean success, such as 1 from `diff --no-index` when files differ. */
  readonly successCodes?: readonly number[];
}

/** A run ended by its deadline or its output limit; what it changed is unknown. */
class GitInterrupted extends Error {}

/** Characters of standard output accepted; a run that writes more fails. */
const outputLimit = 16 * 1024 * 1024;
/** Characters of standard error kept for the failure message. */
const errorLimit = 64 * 1024;

/**
 * Runs the native Git CLI and returns its standard output. Never prompts.
 * Git gets a process group of its own: a run that times out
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
      if (interrupted) {
        const { reason, ended } = interrupted;
        void ended.then((failure) => {
          reject(failure ?? new GitInterrupted(`${command} ${reason}`));
        });
      } else if (code === 0 || (code !== null && options.successCodes?.includes(code))) {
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
 * A worktree path or branch that is already taken. `free-branch` is a branch that no worktree
 * has checked out, so a worktree could still be added for it as it is.
 */
export class AlreadyExists extends Error {
  constructor(
    message: string,
    readonly taken: 'folder' | 'branch' | 'free-branch',
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

/** A branch that some worktree has checked out, so no other worktree can. */
export class CheckedOut extends Error {}

export interface LocalBranch {
  readonly name: string;
  readonly commit: string;
  /** The worktree that has it checked out, when one has. Git allows one at a time. */
  readonly worktree: string | undefined;
  /**
   * The ref this name points at, when it is a symbolic ref and so a second name for another
   * branch. Git checks out the branch it points at, and does not count that as this name's
   * checkout, so nothing above says whether a worktree has it.
   */
  readonly aliasOf: string | undefined;
}

const heads = 'refs/heads/';

/** Reads the local branches under `pattern`, the one committed to last first. */
async function readBranches(
  repository: string,
  pattern: string,
  options: Omit<GitOptions, 'cwd'>,
  limit?: number,
): Promise<LocalBranch[]> {
  const output = await git(
    [
      'for-each-ref',
      '--sort=-committerdate',
      ...(limit === undefined ? [] : [`--count=${String(limit)}`]),
      // NUL after every field: a worktree's path may hold any other character.
      '--format=%(refname)%00%(objectname)%00%(worktreepath)%00%(symref)%00',
      pattern,
    ],
    { ...options, cwd: repository },
  );
  const fields = output.split('\0');
  const branches: LocalBranch[] = [];
  for (let index = 0; index + 3 < fields.length; index += 4) {
    // Git ends each record with a newline, which lands before the next record's name.
    const ref = (fields[index] ?? '').replace(/^\n/, '');
    const worktree = fields[index + 2];
    const symref = fields[index + 3];
    if (!ref.startsWith(heads)) continue;
    branches.push({
      name: ref.slice(heads.length),
      commit: fields[index + 1] ?? '',
      worktree: worktree === '' ? undefined : worktree,
      aliasOf: symref === '' ? undefined : symref,
    });
  }
  return branches;
}

/**
 * The repository's local branches, the one committed to last first, and no more than `limit`.
 * A second name for another branch is left out: the branch is listed under its own name.
 */
export async function listBranches(
  repository: string,
  options: Omit<GitOptions, 'cwd'> & { readonly limit?: number } = {},
): Promise<LocalBranch[]> {
  const { limit, ...gitOptions } = options;
  const read = await readBranches(repository, 'refs/heads', gitOptions, limit);
  return read.filter((branch) => branch.aliasOf === undefined);
}

/** A ref's name as a branch's, where it is one. */
export const branchName = (ref: string): string =>
  ref.startsWith(heads) ? ref.slice(heads.length) : ref;

/**
 * The local branch with exactly this name. A name is matched as a ref and never read as a
 * revision, so `main@{1}`, a tag or a remote's branch finds nothing. A second name for another
 * branch is found, and says so in `aliasOf`.
 */
export async function findBranch(
  repository: string,
  name: string,
  options: Omit<GitOptions, 'cwd'> = {},
): Promise<LocalBranch | undefined> {
  // The pattern also matches refs below it, such as refs/heads/feature/x for refs/heads/feature.
  const found = await readBranches(repository, `${heads}${name}`, options);
  return found.find((branch) => branch.name === name);
}

/** Which branch a new worktree checks out: a new one made at `base`, or one that exists. */
type BranchSource =
  | { readonly base?: string; readonly existing?: never }
  | { readonly existing: true; readonly base?: never };

/**
 * Creates a worktree for a new branch, or with `existing` for a branch that is there. An
 * existing path is refused, never forced. So is an existing branch when a new one was asked
 * for, and a branch that another worktree has checked out. The directory and a new branch are
 * each claimed atomically before Git runs, so of two overlapping calls for either, one wins
 * and the other fails without touching it. If the attempt fails or times out,
 * what it created is removed so it can be retried, but only what it can show is its own: see
 * `removeClaimed`. A branch that was there before the call is never deleted.
 *
 * Git makes a branch itself when asked to check out a name that only a remote has. A branch
 * that is deleted between this call's lookup and Git's checkout can come back that way.
 */
export async function addWorktree(
  repository: string,
  path: string,
  branch: string,
  options: Omit<GitOptions, 'cwd'> & BranchSource = {},
): Promise<void> {
  const { base = 'HEAD', existing = false, ...gitOptions } = options;
  const invalid = new Error(`Invalid branch name: ${JSON.stringify(branch)}`);
  // A leading "-" would read as an option to Git commands that take the name.
  if (branch.startsWith('-')) throw invalid;
  const run = (args: readonly string[]) => git(args, { ...gitOptions, cwd: repository });
  // Fails for an invalid name. --branch also expands "@{-1}", so only a
  // name that comes back unchanged passes.
  if ((await run(['check-ref-format', '--branch', branch])).trim() !== branch) throw invalid;
  const there = await findBranch(repository, branch, gitOptions);
  if (existing) {
    if (!there) throw new Error(`There is no branch named ${branch}`);
    if (there.aliasOf !== undefined) {
      // Git would check out the branch it points at, in a second worktree if one has it.
      throw new Error(`${branch} is another name for ${branchName(there.aliasOf)}`);
    }
    if (there.worktree !== undefined) {
      throw new CheckedOut(`${branch} is checked out in ${there.worktree}`);
    }
  } else if (there) {
    // Seen before anything is claimed, so an interrupted creation below never takes a
    // branch that was already there for its own.
    const free = there.worktree === undefined && there.aliasOf === undefined;
    throw new AlreadyExists(
      `A branch named ${branch} already exists`,
      free ? 'free-branch' : 'branch',
    );
  }
  /** The commit this call makes the branch at. Undefined for a branch that is there already. */
  const madeAt = existing
    ? undefined
    : (await run(['rev-parse', '--verify', '--end-of-options', `${base}^{commit}`])).trim();

  const target = resolvePath(repository, path);
  await mkdir(dirname(target), { recursive: true });
  // Claimed, checked out and removed by its real path, so a symlink on the
  // way that changes meanwhile cannot redirect any of those steps.
  const worktree = join(await realpath(dirname(target)), basename(target));
  try {
    // Fails when anything exists there, so no other call can share the directory.
    await mkdir(worktree);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    throw new AlreadyExists(`${target} already exists`, 'folder', { cause: error });
  }
  const undo = () => removeClaimed(repository, worktree, branch, madeAt, gitOptions.env);

  if (madeAt !== undefined) {
    try {
      // An empty old value creates the branch only if it does not exist yet.
      // --no-deref keeps a symbolic ref from redirecting the write to its target.
      await run(['update-ref', '--no-deref', `${heads}${branch}`, madeAt, '']);
    } catch (error) {
      // Only an interrupted update may have created the branch; a failed one created nothing.
      if (error instanceof GitInterrupted) throw await withUndo(error, undo);
      await rmdir(worktree);
      throw /already exists/i.test(String(error))
        ? new AlreadyExists(`A branch named ${branch} already exists`, 'branch', { cause: error })
        : error;
    }
  }
  try {
    await run(['worktree', 'add', '--', worktree, branch]);
  } catch (error) {
    throw await withUndo(error, undo);
  }
}

/** Runs `undo` after a failure and returns the error to throw, with any undo failure attached. */
async function withUndo(error: unknown, undo: () => Promise<void>): Promise<unknown> {
  try {
    await undo();
    return error;
  } catch (undoError) {
    return new AggregateError(
      [error, undoError],
      `${String(error)}; removing what it created failed: ${String(undoError)}`,
      { cause: undoError },
    );
  }
}

/**
 * Removes what a failed `addWorktree` created, after its
 * deadline has passed. Git deletes the checkout of an add it abandons, which
 * frees the path for another caller, so each step first shows ownership:
 *
 * - The worktree registered at the path is removed only while it has this
 *   call's branch checked out and holds nothing but the checkout: no changed,
 *   untracked or ignored files. Git removes it and refuses a locked one.
 * - The directory is removed only while empty.
 * - The branch is deleted only when the call made it, which the caller says by
 *   passing `madeAt`, the commit it made the branch at. That is never worked
 *   out here from what the branch looks like: a branch that was there before
 *   can sit at the same commit with no worktree. A branch the call made is
 *   deleted only while it still points at that commit and no other worktree
 *   has it checked out, so no commit and no checkout is lost. A branch that an
 *   interrupted creation may have made counts as this call's. The checks and
 *   the deletion are separate Git commands, so a checkout of the branch that
 *   lands between them goes unseen.
 */
async function removeClaimed(
  repository: string,
  worktree: string,
  branch: string,
  madeAt: string | undefined,
  env: NodeJS.ProcessEnv | undefined,
): Promise<void> {
  const undo = (args: readonly string[]) =>
    git(args, { cwd: repository, ...(env === undefined ? {} : { env }) });
  const ref = `${heads}${branch}`;
  const checkedOut = new Map(
    (await listWorktrees(repository, env)).map((entry) => [entry.path, entry.ref]),
  );
  if (checkedOut.get(worktree) === ref) {
    // `git worktree remove` would delete ignored files, which may be someone's work.
    const status = await git(
      ['status', '--porcelain', '--ignored', '--untracked-files=all', '-z'],
      {
        cwd: worktree,
        ...(env === undefined ? {} : { env }),
      },
    );
    if (status !== '')
      throw new Error(`${worktree} has files besides the checkout, so it was kept`);
    await undo(['worktree', 'remove', '--', worktree]);
    checkedOut.delete(worktree);
  }
  try {
    await rmdir(worktree);
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    // ENOTEMPTY: with no registration of this call's, the contents are someone else's.
    if (code !== 'ENOENT' && code !== 'ENOTEMPTY') throw error;
  }
  if (madeAt === undefined || [...checkedOut.values()].includes(ref)) return;
  // The pattern also matches refs below it, such as refs/heads/feature/x for refs/heads/feature.
  const refs = await undo(['for-each-ref', '--format=%(refname) %(objectname)', ref]);
  if (refs.split('\n').includes(`${ref} ${madeAt}`)) {
    // The old value makes the deletion fail if the branch moved meanwhile;
    // --no-deref deletes a symbolic ref put in its place, never the target.
    await undo(['update-ref', '--no-deref', '-d', ref, madeAt]);
  }
}

export interface WorktreeEntry {
  readonly path: string;
  /** The full ref checked out, such as refs/heads/main; undefined when detached. */
  readonly ref: string | undefined;
  /** The lock reason, '' for a lock without one; undefined when unlocked. */
  readonly locked: string | undefined;
  readonly prunable: boolean;
}

/** The worktrees of the repository at `cwd`, the main worktree first. */
export async function listWorktrees(
  cwd: string,
  env?: NodeJS.ProcessEnv,
): Promise<WorktreeEntry[]> {
  const output = await git(['worktree', 'list', '--porcelain', '-z'], {
    cwd,
    ...(env === undefined ? {} : { env }),
  });
  const entries: WorktreeEntry[] = [];
  let current: { -readonly [K in keyof WorktreeEntry]: WorktreeEntry[K] } | undefined;
  for (const field of output.split('\0')) {
    if (field.startsWith('worktree ')) {
      current = {
        path: field.slice('worktree '.length),
        ref: undefined,
        locked: undefined,
        prunable: false,
      };
      entries.push(current);
    } else if (!current) {
      continue;
    } else if (field.startsWith('branch ')) {
      current.ref = field.slice('branch '.length);
    } else if (field === 'locked' || field.startsWith('locked ')) {
      current.locked = field.slice('locked '.length);
    } else if (field === 'prunable' || field.startsWith('prunable ')) {
      current.prunable = true;
    }
  }
  return entries;
}
