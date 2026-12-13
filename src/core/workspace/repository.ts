import { realpath, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { git, listWorktrees } from '../git/git';
import type { BranchHolder, CheckoutState } from '@shared/workspace';
import type { ProjectRecord, WorkspaceRecord } from './catalog';
import { WorkspaceError } from './errors';

export async function resolveRepository(
  folder: string,
  env: NodeJS.ProcessEnv,
): Promise<{ root: string; name: string }> {
  const run = (args: readonly string[], cwd = folder) => git(args, { cwd, env });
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
  const [first] = await listWorktrees(folder, env);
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

export async function currentBase(root: string, env: NodeJS.ProcessEnv): Promise<string> {
  const options = { cwd: root, env };
  try {
    return (await git(['symbolic-ref', '--quiet', '--short', 'HEAD'], options)).trim();
  } catch {
    return (await git(['rev-parse', '--short', 'HEAD'], options)).trim();
  }
}

/** Git locks a worktree as "initializing" until its add completes, so a creation that died midway is incomplete. */
export async function observeCheckouts(
  projectRoot: string,
  paths: readonly string[],
  env: NodeJS.ProcessEnv,
): Promise<Map<string, CheckoutState>> {
  const byPath = new Map(
    (await listWorktrees(projectRoot, env)).map((entry) => [entry.path, entry]),
  );
  const states = new Map<string, CheckoutState>();
  for (const path of paths) {
    // Git lists real paths.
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

export async function branchHolders(
  project: ProjectRecord,
  env: NodeJS.ProcessEnv,
  records: readonly WorkspaceRecord[],
  displayPath: (path: string) => string,
): Promise<(worktree: string) => BranchHolder> {
  // A vanished folder is matched by its parent's real path, as Git listed it when added.
  const listedAs = (path: string) =>
    realpath(path).catch(async () =>
      join(await realpath(dirname(path)).catch(() => dirname(path)), basename(path)),
    );
  const workspaces = new Map<string, NonNullable<BranchHolder['workspace']>>();
  for (const record of records) {
    workspaces.set(await listedAs(record.path), {
      name: record.name,
      archived: record.archivedAt !== null,
    });
  }
  const prunable = new Set(
    (await listWorktrees(project.root, env))
      .filter((entry) => entry.prunable)
      .map((entry) => entry.path),
  );
  return (worktree) => ({
    displayPath: displayPath(worktree),
    workspace: workspaces.get(worktree) ?? null,
    gone: prunable.has(worktree),
  });
}
