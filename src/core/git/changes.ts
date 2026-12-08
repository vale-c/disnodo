import type {
  ChangedFile,
  ChangeSummary,
  WorkspaceChanges,
  WorkspaceCommits,
} from '@shared/workspace';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { git } from './git';

/** Plain patches whatever the user's config says, so the window can parse their headers. */
const patchFlags = ['--no-color', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/'];
/** Untracked files shown as additions; past this, the rest are counted, not diffed. */
const untrackedLimit = 200;
/** Patch text sent to the window; a larger change set is cut at a file boundary. */
const patchLimit = 4 * 1024 * 1024;

interface ChangeOptions {
  /** The checkout. */
  readonly cwd: string;
  /** The branch the workspace's work is compared with, such as main. */
  readonly base: string;
  /** Where to compare from when the base branch has no common history with HEAD. */
  readonly fallback: string;
  readonly env: NodeJS.ProcessEnv;
}

/**
 * The commit the workspace's work starts from: where HEAD and the base branch meet. Comparing
 * the working tree with it shows the branch's commits and its uncommitted changes together,
 * as a pull request would, and stays right after the base branch moves on.
 */
async function startOf({ cwd, base, fallback, env }: ChangeOptions): Promise<string> {
  try {
    return (await git(['merge-base', 'HEAD', base], { cwd, env })).trim();
  } catch {
    return fallback;
  }
}

/** Files changed since the merge-base, with line counts, untracked files included. */
export async function changeSummary(options: ChangeOptions): Promise<ChangeSummary> {
  const { files } = await listChanges(options, await startOf(options));
  return summarize(files);
}

/** Every change since the merge-base, with a patch the window can render. */
export async function workspaceChanges(options: ChangeOptions): Promise<WorkspaceChanges> {
  const { cwd, env } = options;
  const start = await startOf(options);
  const { files, untracked } = await listChanges(options, start);
  let patch = await git(['diff', ...patchFlags, '-M', start], {
    cwd,
    env,
    timeoutMs: 60_000,
  });
  let truncated = false;
  for (const path of untracked.slice(0, untrackedLimit)) {
    if (patch.length > patchLimit) break;
    patch += await untrackedPatch(cwd, path, env);
  }
  if (patch.length > patchLimit) {
    const cut = patch.lastIndexOf('\ndiff --git ', patchLimit);
    patch = cut > 0 ? patch.slice(0, cut + 1) : '';
    truncated = true;
  }
  if (untracked.length > untrackedLimit) truncated = true;
  return { base: options.base, ...summarize(files), files, patch, truncated };
}

/** Commits listed by name; past this, the rest are counted. */
const commitLimit = 30;

/** The commits on HEAD since the merge-base, newest first. */
export async function workspaceCommits(options: ChangeOptions): Promise<WorkspaceCommits> {
  const { cwd, env } = options;
  const range = `${await startOf(options)}..HEAD`;
  const [log, count] = await Promise.all([
    git(['log', '-z', `--max-count=${commitLimit}`, '--format=%h%x09%s', range], { cwd, env }),
    git(['rev-list', '--count', range], { cwd, env }),
  ]);
  const commits = log
    .split('\0')
    .filter(Boolean)
    .map((entry) => {
      const tab = entry.indexOf('\t');
      return { hash: entry.slice(0, tab), subject: entry.slice(tab + 1) };
    });
  return { base: options.base, commits, total: Number(count.trim()) || commits.length };
}

function summarize(files: readonly ChangedFile[]): ChangeSummary {
  let additions = 0;
  let deletions = 0;
  for (const file of files) {
    additions += file.additions ?? 0;
    deletions += file.deletions ?? 0;
  }
  return { fileCount: files.length, additions, deletions };
}

async function listChanges(
  { cwd, env }: ChangeOptions,
  start: string,
): Promise<{ files: ChangedFile[]; untracked: string[] }> {
  const [numstat, status, others] = await Promise.all([
    git(['diff', '--numstat', '-z', '-M', start], { cwd, env }),
    git(['diff', '--name-status', '-z', '-M', start], { cwd, env }),
    git(['ls-files', '--others', '--exclude-standard', '-z'], { cwd, env }),
  ]);
  const counts = parseNumstat(numstat);
  const files: ChangedFile[] = parseNameStatus(status).map((file) => ({
    ...file,
    ...(counts.get(file.path) ?? { additions: null, deletions: null }),
  }));
  const untracked = others.split('\0').filter(Boolean);
  for (const [index, path] of untracked.entries()) {
    const lines = index < untrackedLimit ? await lineCount(cwd, path, env) : null;
    files.push({ path, oldPath: null, status: 'added', additions: lines, deletions: 0 });
  }
  files.sort((a, b) => a.path.localeCompare(b.path));
  return { files, untracked };
}

/** `git diff --numstat -z`: counts by new path; null counts for a binary file. */
function parseNumstat(
  output: string,
): Map<string, { additions: number | null; deletions: number | null }> {
  const counts = new Map<string, { additions: number | null; deletions: number | null }>();
  const fields = output.split('\0');
  for (let index = 0; index < fields.length; index++) {
    const field = fields[index] ?? '';
    if (field === '') continue;
    const [added = '-', deleted = '-', path = ''] = field.split('\t');
    const count = (value: string) => (value === '-' ? null : Number(value));
    // A rename has an empty path here, then the old and the new path as fields of their own.
    const newPath = path === '' ? (fields[(index += 2)] ?? '') : path;
    counts.set(newPath, { additions: count(added), deletions: count(deleted) });
  }
  return counts;
}

const statuses: Record<string, ChangedFile['status']> = {
  A: 'added',
  D: 'deleted',
  M: 'modified',
  R: 'renamed',
  C: 'added',
  T: 'modified',
  U: 'modified',
};

/** `git diff --name-status -z`. */
function parseNameStatus(output: string): Omit<ChangedFile, 'additions' | 'deletions'>[] {
  const files: Omit<ChangedFile, 'additions' | 'deletions'>[] = [];
  const fields = output.split('\0');
  for (let index = 0; index < fields.length; index++) {
    const code = fields[index] ?? '';
    if (code === '') continue;
    const status = statuses[code[0] ?? ''] ?? 'modified';
    if (code.startsWith('R') || code.startsWith('C')) {
      const oldPath = fields[++index] ?? '';
      const path = fields[++index] ?? '';
      files.push({ path, oldPath: status === 'renamed' ? oldPath : null, status });
    } else {
      files.push({ path: fields[++index] ?? '', oldPath: null, status });
    }
  }
  return files;
}

/** A new file's patch. `diff --no-index` exits 1 when the files differ, which they do. */
function untrackedPatch(cwd: string, path: string, env: NodeJS.ProcessEnv): Promise<string> {
  return git(['diff', ...patchFlags, '--no-index', '--', '/dev/null', path], {
    cwd,
    env,
    successCodes: [1],
  });
}

async function lineCount(
  cwd: string,
  path: string,
  env: NodeJS.ProcessEnv,
): Promise<number | null> {
  const stat = await git(['diff', '--numstat', '--no-index', '--', '/dev/null', path], {
    cwd,
    env,
    successCodes: [1],
  }).catch(() => '');
  const added = stat.split('\t')[0];
  return added === undefined || added === '' || added === '-' ? null : Number(added);
}

/**
 * Puts one changed file back as it is at the merge-base, in the working tree and the index:
 * edits and deletions are undone, a file the work added is removed, and a renamed file goes
 * back to its old name. Commits stay as they are, so the result is an uncommitted change.
 * Refuses a path that is not among the workspace's changes now.
 */
export async function discardFile(options: ChangeOptions, path: string): Promise<void> {
  const { cwd, env } = options;
  const start = await startOf(options);
  const { files } = await listChanges(options, start);
  const file = files.find((each) => each.path === path);
  if (!file) throw new Error(`${path} has no changes to discard.`);
  const inStart = async (name: string) =>
    git(['cat-file', '-e', `${start}:${name}`], { cwd, env }).then(
      () => true,
      () => false,
    );
  const restore = (name: string) =>
    git(['restore', `--source=${start}`, '--staged', '--worktree', '--', name], { cwd, env });
  const remove = async (name: string) => {
    await git(['rm', '-q', '--cached', '--ignore-unmatch', '--', name], { cwd, env });
    await rm(join(cwd, name), { force: true });
  };
  if (file.oldPath) {
    await remove(file.path);
    await restore(file.oldPath);
  } else if (await inStart(file.path)) {
    await restore(file.path);
  } else {
    await remove(file.path);
  }
}
