import { spawn } from 'node:child_process';
import { mkdir, realpath, rmdir } from 'node:fs/promises';
import { basename, dirname, join, resolve as resolvePath } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { childEnvironment } from '../process/environment';

interface GitOptions {
  readonly cwd: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly timeoutMs?: number;
  /** Exit codes besides 0 that mean success, such as 1 from `diff --no-index`. */
  readonly successCodes?: readonly number[];
}

/** A run ended by its deadline or output limit: what it changed is unknown. */
class GitInterrupted extends Error {}

const outputLimit = 16 * 1024 * 1024;
const errorLimit = 64 * 1024;

/** Runs Git in a process group of its own; a timeout ends the whole group, hooks included. */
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
    let interrupted: { reason: string; ended: Promise<Error | undefined> } | undefined;
    const interrupt = (reason: string) => {
      interrupted ??= {
        reason,
        ended: endGroup(child.pid)
          .then(
            () => undefined,
            (error: unknown) => (error instanceof Error ? error : new Error(String(error))),
          )
          // An escaped process may hold the pipes, so 'close' needs them destroyed.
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

function signalGroup(group: number, signal: NodeJS.Signals | 0): boolean {
  try {
    process.kill(-group, signal);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
    return false;
  }
}

/** `free-branch`: the branch exists and no worktree has it. */
export class AlreadyExists extends Error {
  constructor(
    message: string,
    readonly taken: 'folder' | 'branch' | 'free-branch',
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

interface LocalBranch {
  readonly name: string;
  readonly commit: string;
  /** Committer date of its commit, in epoch milliseconds. */
  readonly date: number;
  readonly worktree: string | undefined;
  /** Set when this name is a symbolic ref to another branch. */
  readonly aliasOf: string | undefined;
}

const heads = 'refs/heads/';
const remotes = 'refs/remotes/';

/** Newest commit first; `pattern` is a ref or a folder of refs under `prefix`. */
async function readRefs(
  repository: string,
  prefix: string,
  pattern: string,
  options: Omit<GitOptions, 'cwd'>,
  limit?: number,
): Promise<LocalBranch[]> {
  const output = await git(
    [
      'for-each-ref',
      '--sort=-committerdate',
      ...(limit === undefined ? [] : [`--count=${String(limit)}`]),
      // NUL separators: a worktree's path may hold any other character.
      '--format=%(refname)%00%(objectname)%00%(committerdate:unix)%00%(worktreepath)%00%(symref)%00',
      pattern,
    ],
    { ...options, cwd: repository },
  );
  const fields = output.split('\0');
  const branches: LocalBranch[] = [];
  for (let index = 0; index + 4 < fields.length; index += 5) {
    // Git's newline after each record lands before the next name.
    const ref = (fields[index] ?? '').replace(/^\n/, '');
    const worktree = fields[index + 3];
    const symref = fields[index + 4];
    if (!ref.startsWith(prefix)) continue;
    branches.push({
      name: ref.slice(prefix.length),
      commit: fields[index + 1] ?? '',
      date: Number(fields[index + 2] ?? 0) * 1000,
      worktree: worktree === '' ? undefined : worktree,
      aliasOf: symref === '' ? undefined : symref,
    });
  }
  return branches;
}

const readBranches = (
  repository: string,
  pattern: string,
  options: Omit<GitOptions, 'cwd'>,
  limit?: number,
) => readRefs(repository, heads, pattern, options, limit);

export async function listBranches(
  repository: string,
  options: Omit<GitOptions, 'cwd'> & { readonly limit?: number } = {},
): Promise<LocalBranch[]> {
  const { limit, ...gitOptions } = options;
  const read = await readBranches(repository, 'refs/heads', gitOptions, limit);
  return read.filter((branch) => branch.aliasOf === undefined);
}

export interface RemoteBranch {
  /** With its remote: `origin/fix`. */
  readonly name: string;
  readonly remote: string;
  readonly commit: string;
  readonly date: number;
}

/** What `git fetch` last saw; this never fetches. Skips `origin/HEAD`. */
export async function listRemoteBranches(
  repository: string,
  options: Omit<GitOptions, 'cwd'> & { readonly limit?: number } = {},
): Promise<RemoteBranch[]> {
  const { limit, ...gitOptions } = options;
  const names = (await git(['remote'], { ...gitOptions, cwd: repository }))
    .split('\n')
    .filter(Boolean)
    // Longest first, so a remote named `a/b` wins over `a`.
    .sort((a, b) => b.length - a.length);
  const read = await readRefs(repository, remotes, 'refs/remotes', gitOptions, limit);
  return read.flatMap(({ name, commit, date, aliasOf }) => {
    const remote = names.find((each) => name.startsWith(`${each}/`));
    return aliasOf === undefined && remote !== undefined ? [{ name, remote, commit, date }] : [];
  });
}

export const branchName = (ref: string): string =>
  ref.startsWith(heads) ? ref.slice(heads.length) : ref;

/** Exact local branch names only: `main@{1}`, tags and remote branches find nothing. */
export async function findBranch(
  repository: string,
  name: string,
  options: Omit<GitOptions, 'cwd'> = {},
): Promise<LocalBranch | undefined> {
  // The pattern also matches refs below it (feature/x for feature).
  const found = await readBranches(repository, `${heads}${name}`, options);
  return found.find((branch) => branch.name === name);
}

type BranchSource =
  | { readonly base?: string; readonly existing?: never }
  | { readonly existing: true; readonly base?: never };

/** Never forces; a failed attempt removes only what it can prove it made (`removeClaimed`). */
export async function addWorktree(
  repository: string,
  path: string,
  branch: string,
  options: Omit<GitOptions, 'cwd'> & BranchSource = {},
): Promise<void> {
  const { base = 'HEAD', existing = false, ...gitOptions } = options;
  const invalid = new Error(`Invalid branch name: ${JSON.stringify(branch)}`);
  // A leading "-" would read as an option.
  if (branch.startsWith('-')) throw invalid;
  const run = (args: readonly string[]) => git(args, { ...gitOptions, cwd: repository });
  // --branch expands "@{-1}", so only a name that comes back unchanged is valid.
  if ((await run(['check-ref-format', '--branch', branch])).trim() !== branch) throw invalid;
  const there = await findBranch(repository, branch, gitOptions);
  if (existing) {
    if (!there) throw new Error(`There is no branch named ${branch}`);
    if (there.aliasOf !== undefined) {
      // Git would check out the branch it points at, possibly in a second worktree.
      throw new Error(`${branch} is another name for ${branchName(there.aliasOf)}`);
    }
    if (there.worktree !== undefined) {
      throw new Error(`${branch} is checked out in ${there.worktree}`);
    }
  } else if (there) {
    // Seen before claiming anything, so removeClaimed never deletes a branch that was already there.
    const free = there.worktree === undefined && there.aliasOf === undefined;
    throw new AlreadyExists(
      `A branch named ${branch} already exists`,
      free ? 'free-branch' : 'branch',
    );
  }
  const madeAt = existing
    ? undefined
    : (await run(['rev-parse', '--verify', '--end-of-options', `${base}^{commit}`])).trim();

  const target = resolvePath(repository, path);
  await mkdir(dirname(target), { recursive: true });
  // Real path throughout, so a symlink that changes on the way cannot redirect a step.
  const worktree = join(await realpath(dirname(target)), basename(target));
  try {
    // Fails if anything exists there, so no other call shares the directory.
    await mkdir(worktree);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    throw new AlreadyExists(`${target} already exists`, 'folder', { cause: error });
  }
  const undo = () => removeClaimed(repository, worktree, branch, madeAt, gitOptions.env);

  if (madeAt !== undefined) {
    try {
      // The empty old value creates only if absent; --no-deref never writes through a symbolic ref.
      await run(['update-ref', '--no-deref', `${heads}${branch}`, madeAt, '']);
    } catch (error) {
      // Only an interrupted update may have made the branch.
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

/** Each step only on proof the failed `addWorktree` made it. A checkout landing between check and delete goes unseen. */
export async function removeClaimed(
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
    // `git worktree remove` deletes ignored files, which may be someone's work.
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
    // ENOTEMPTY: the contents are someone else's.
    if (code !== 'ENOENT' && code !== 'ENOTEMPTY') throw error;
  }
  if (madeAt === undefined || [...checkedOut.values()].includes(ref)) return;
  const refs = await undo(['for-each-ref', '--format=%(refname) %(objectname)', ref]);
  if (refs.split('\n').includes(`${ref} ${madeAt}`)) {
    // The old value fails the delete if the branch moved; --no-deref never deletes a symref's target.
    await undo(['update-ref', '--no-deref', '-d', ref, madeAt]);
  }
}

export interface WorktreeEntry {
  readonly path: string;
  /** Full ref, such as refs/heads/main; undefined when detached. */
  readonly ref: string | undefined;
  /** The lock reason, '' without one; undefined when unlocked. */
  readonly locked: string | undefined;
  readonly prunable: boolean;
}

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
