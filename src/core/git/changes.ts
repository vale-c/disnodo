import type { ChangedFile, ChangeSummary, WorkspaceChanges } from '@shared/workspace';
import { constants } from 'node:fs';
import { lstat, open, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { git } from './git';

/** Plain patches whatever the user's config says, so the window can parse them. */
const patchFlags = ['--no-color', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/'];
/** Untracked files diffed; past this the rest are counted only. */
const untrackedLimit = 200;
/** Patch size sent to the window; more is cut at a file boundary. */
const patchLimit = 4 * 1024 * 1024;
/** Git's default core.bigFileThreshold: it treats a larger file as binary. */
const gitBinarySize = 512 * 1024 * 1024;
const newline = 0x0a;

interface ChangeOptions {
  readonly cwd: string;
  readonly base: string;
  /** Where to compare from when base shares no history with HEAD. */
  readonly fallback: string;
  readonly env: NodeJS.ProcessEnv;
}

/** The merge-base, so the comparison shows what a pull request would. */
async function startOf({ cwd, base, fallback, env }: ChangeOptions): Promise<string> {
  try {
    return (await git(['merge-base', 'HEAD', base], { cwd, env })).trim();
  } catch {
    return fallback;
  }
}

export async function changeSummary(options: ChangeOptions): Promise<ChangeSummary> {
  const { files } = await listChanges(options, await startOf(options));
  return summarize(files);
}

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
  const lines = await lineCounts(cwd, untracked.slice(0, untrackedLimit), env);
  for (const [index, path] of untracked.entries()) {
    const additions = lines[index] ?? null;
    files.push({ path, oldPath: null, status: 'added', additions, deletions: 0 });
  }
  files.sort((a, b) => a.path.localeCompare(b.path));
  return { files, untracked };
}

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
    // A rename has an empty path, then the old and new paths as their own fields.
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

/** `diff --no-index` exits 1 when the files differ. */
function untrackedPatch(cwd: string, path: string, env: NodeJS.ProcessEnv): Promise<string> {
  return git(['diff', ...patchFlags, '--no-index', '--', '/dev/null', path], {
    cwd,
    env,
    successCodes: [1],
  });
}

/** Lines in each untracked file, as `diff --numstat` counts them without a process for each. */
async function lineCounts(
  cwd: string,
  paths: readonly string[],
  env: NodeJS.ProcessEnv,
): Promise<(number | null)[]> {
  if (paths.length === 0) return [];
  // Each answer is the path, the attribute's name and its value.
  const attributes = (
    await git(['check-attr', '-z', 'diff', '--', ...paths], { cwd, env }).catch(() => '')
  ).split('\0');
  return Promise.all(
    paths.map((path, index) => lineCount(join(cwd, path), attributes[index * 3 + 2])),
  );
}

/** Null for what Git calls binary, and for what cannot be read. */
async function lineCount(path: string, diffAttribute: string | undefined): Promise<number | null> {
  if (diffAttribute === 'unset') return null;
  try {
    // Git stores a link as its target, on one line.
    if ((await lstat(path)).isSymbolicLink()) return 1;
    const handle = await open(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > gitBinarySize) return null;
      let lines = 0;
      let last = newline;
      let start = true;
      for await (const chunk of handle.createReadStream({ autoClose: false })) {
        const bytes = chunk as Buffer;
        if (start && diffAttribute !== 'set' && bytes.subarray(0, 8000).includes(0)) return null;
        start = false;
        for (let at = bytes.indexOf(newline); at !== -1; at = bytes.indexOf(newline, at + 1)) {
          lines++;
        }
        last = bytes.at(-1) ?? last;
      }
      return last === newline ? lines : lines + 1;
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}

/** Restores one file to the merge-base in the working tree and index; commits stay. */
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
