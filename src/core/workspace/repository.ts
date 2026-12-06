import { realpath, stat } from 'node:fs/promises';
import { basename } from 'node:path';
import { git, parseWorktreeList } from '../git/git';
import type { CheckoutState } from '@shared/workspace';
import { WorkspaceError } from './errors';

export interface RepositoryRoot {
  /** Real path of the main worktree. */
  readonly root: string;
  readonly name: string;
}

/**
 * Resolves any folder inside a repository, including a linked worktree, to
 * the repository's main worktree. Bare repositories and repositories without
 * a commit are refused: there is nothing to branch a workspace from.
 */
export async function resolveRepository(
  folder: string,
  env?: NodeJS.ProcessEnv,
): Promise<RepositoryRoot> {
  const run = (args: readonly string[], cwd = folder) =>
    git(args, { cwd, ...(env === undefined ? {} : { env }) });
  try {
    if (!(await stat(folder)).isDirectory()) throw new WorkspaceError(`${folder} is not a folder`);
  } catch (error) {
    if (error instanceof WorkspaceError) throw error;
    throw new WorkspaceError(`${folder} cannot be opened`, { cause: error });
  }
  let bare: string;
  try {
    bare = (await run(['rev-parse', '--is-bare-repository'])).trim();
  } catch (error) {
    throw new WorkspaceError(`${folder} is not inside a Git repository`, { cause: error });
  }
  if (bare === 'true') throw new WorkspaceError(`${folder} is a bare repository, with no checkout`);
  // The first entry is always the main worktree.
  const [first] = parseWorktreeList(await run(['worktree', 'list', '--porcelain', '-z']));
  if (!first) throw new WorkspaceError(`${folder} has no main worktree`);
  const root = await realpath(first.path);
  try {
    await run(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], root);
  } catch (error) {
    throw new WorkspaceError(`${basename(root)} has no commits yet. Commit once, then add it.`, {
      cause: error,
    });
  }
  return { root, name: basename(root) || root };
}

/** The branch the main worktree has checked out, or its short commit when detached. */
export async function currentBase(root: string, env?: NodeJS.ProcessEnv): Promise<string> {
  const options = { cwd: root, ...(env === undefined ? {} : { env }) };
  try {
    return (await git(['symbolic-ref', '--quiet', '--short', 'HEAD'], options)).trim();
  } catch {
    return (await git(['rev-parse', '--short', 'HEAD'], options)).trim();
  }
}

/**
 * Each workspace path's checkout, as the project's worktree list and the
 * filesystem report it. Git locks a worktree as "initializing" until its
 * add completes, so a creation that died midway shows as incomplete. Git
 * lists real paths, so a path through a symlink is matched by its own.
 */
export async function observeCheckouts(
  projectRoot: string,
  paths: readonly string[],
  env?: NodeJS.ProcessEnv,
): Promise<Map<string, CheckoutState>> {
  const output = await git(['worktree', 'list', '--porcelain', '-z'], {
    cwd: projectRoot,
    ...(env === undefined ? {} : { env }),
  });
  const byPath = new Map(parseWorktreeList(output).map((entry) => [entry.path, entry]));
  const states = new Map<string, CheckoutState>();
  for (const path of paths) {
    const entry = byPath.get(await realpath(path).catch(() => path));
    const exists = await isDirectory(path);
    if (!entry || entry.prunable) {
      states.set(path, { kind: exists && entry === undefined ? 'incomplete' : 'missing' });
    } else if (!exists) {
      states.set(path, { kind: 'missing' });
    } else if (entry.locked === 'initializing') {
      states.set(path, { kind: 'incomplete' });
    } else {
      const ref = entry.ref;
      states.set(path, {
        kind: 'ready',
        branch: ref?.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : null,
      });
    }
  }
  return states;
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}
