import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, normalize, relative, sep } from 'node:path';

export interface CopyReport {
  readonly copied: readonly string[];
  /** Targets that already existed; never overwritten, so a user's edits survive. */
  readonly skipped: readonly string[];
}

/**
 * Copies explicitly approved files, given relative to `sourceRoot`, to the
 * same place under `targetRoot`. Every path must name a regular file inside
 * the source tree, checked before anything is written. In the target, an
 * existing file is never overwritten and a symlinked directory is refused.
 */
export async function copyApprovedFiles(
  sourceRoot: string,
  targetRoot: string,
  paths: readonly string[],
): Promise<CopyReport> {
  const sourceBase = await realpath(sourceRoot);
  const targetBase = await realpath(targetRoot);
  const relativePaths = paths.map(safeRelativePath);
  for (const relativePath of relativePaths) {
    await requireRegularFileWithin(sourceBase, join(sourceBase, relativePath), relativePath);
  }

  const copied: string[] = [];
  const skipped: string[] = [];
  for (const relativePath of relativePaths) {
    await makeDirectoriesWithin(targetBase, dirname(relativePath), relativePath);
    // Accepted risk: copyFile resolves the path again, so a process that
    // swaps a checked directory for a symlink in between can redirect the
    // read or the write. Closing that needs lookups relative to directory
    // descriptors (openat), which Node lacks. Workspace processes already
    // run as the user and could copy the file themselves.
    try {
      // EXCL refuses an existing file or symlink at the target.
      await copyFile(
        join(sourceBase, relativePath),
        join(targetBase, relativePath),
        constants.COPYFILE_EXCL,
      );
      copied.push(relativePath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      skipped.push(relativePath);
    }
  }
  return { copied, skipped };
}

function safeRelativePath(path: string): string {
  const normalized = normalize(path);
  if (
    path.trim() === '' ||
    isAbsolute(path) ||
    normalized === '..' ||
    normalized.startsWith(`..${sep}`) ||
    normalized === '.'
  ) {
    throw new Error(
      `Refusing to copy ${JSON.stringify(path)}: not a relative path inside the project`,
    );
  }
  return normalized;
}

async function requireRegularFileWithin(base: string, file: string, label: string): Promise<void> {
  const stats = await lstat(file);
  if (!stats.isFile()) throw new Error(`Refusing to copy ${label}: not a regular file`);
  // A symlinked parent directory would make the real file live elsewhere.
  if (!isWithin(base, await realpath(file))) {
    throw new Error(`Refusing to copy ${label}: it resolves outside the project`);
  }
}

/** Creates each missing directory of `relativeDir` under `base`, refusing to pass through symlinks. */
async function makeDirectoriesWithin(
  base: string,
  relativeDir: string,
  label: string,
): Promise<void> {
  let current = base;
  for (const segment of relativeDir === '.' ? [] : relativeDir.split(sep)) {
    current = join(current, segment);
    try {
      const stats = await lstat(current);
      if (!stats.isDirectory()) {
        throw new Error(
          `Refusing to copy ${label}: ${segment} is not a plain directory in the workspace`,
        );
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      await mkdir(current);
    }
  }
}

export function isWithin(base: string, path: string): boolean {
  const fromBase = relative(base, path);
  return (
    fromBase === '' ||
    (fromBase !== '..' && !fromBase.startsWith(`..${sep}`) && !isAbsolute(fromBase))
  );
}
