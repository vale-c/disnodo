import type { FileContent, FileSave, WorkspaceFiles } from '@shared/workspace';
import { constants } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { access, open, readFile, realpath, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, normalize, sep } from 'node:path';
import { isWithin } from '../environment/files';
import { git } from './git';

/** Paths sent to the window; a checkout with more lists this many. */
const fileLimit = 20_000;
/** Bytes read to show or save a file; a larger one is named, not shown. */
const readLimit = 1024 * 1024;
/** Bytes looked at for a NUL, as Git does, to tell binary from text. */
const binaryProbe = 8_000;

/** Tracked and untracked files, ignored ones aside, sorted as paths. */
export async function listFiles(cwd: string, env: NodeJS.ProcessEnv): Promise<WorkspaceFiles> {
  const out = await git(['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd,
    env,
    timeoutMs: 30_000,
  });
  const paths = [...new Set(out.split('\0').filter(Boolean))].sort();
  return { paths: paths.slice(0, fileLimit), truncated: paths.length > fileLimit };
}

/**
 * Resolves a path of the checkout to the real file. It must stay inside the checkout once every
 * symlink is resolved, so the window cannot reach anything else on disk through it.
 */
async function resolveInside(root: string, path: string): Promise<string> {
  const normalized = normalize(path);
  if (isAbsolute(path) || normalized === '..' || normalized.startsWith(`..${sep}`)) {
    throw new Error(`${path} is not inside the workspace.`);
  }
  const base = await realpath(root);
  const real = await realpath(join(base, normalized));
  if (!isWithin(base, real)) throw new Error(`${path} is not inside the workspace.`);
  return real;
}

const versionOf = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/** Reads a file of the checkout to show it and, when its bytes survive a round trip, to edit it. */
export async function readWorkspaceFile(root: string, path: string): Promise<FileContent> {
  const real = await resolveInside(root, path);
  const handle = await open(real, 'r');
  try {
    const stats = await handle.stat();
    if (!stats.isFile()) throw new Error(`${path} is not a file.`);
    if (stats.size > readLimit) return { kind: 'too-large', size: stats.size };
    const buffer = Buffer.alloc(stats.size);
    const { bytesRead } = await handle.read(buffer, 0, stats.size, 0);
    const bytes = buffer.subarray(0, bytesRead);
    if (bytes.subarray(0, binaryProbe).includes(0)) return { kind: 'binary' };
    const text = bytes.toString('utf8');
    return {
      kind: 'text',
      text,
      version: versionOf(bytes),
      readOnly: await readOnlyReason(real, bytes, text),
    };
  } finally {
    await handle.close();
  }
}

/** Why saving this file could change bytes the developer did not touch, or refuse; null if neither. */
async function readOnlyReason(real: string, bytes: Buffer, text: string): Promise<string | null> {
  // Anything but UTF-8 would be rewritten as UTF-8 on save.
  if (!Buffer.from(text, 'utf8').equals(bytes)) return 'Not UTF-8 text, so it opens read-only.';
  // The editor keeps one line ending, so a file that mixes them would be rewritten.
  const crlf = text.split('\r\n').length - 1;
  const cr = text.split('\r').length - 1;
  const lf = text.split('\n').length - 1;
  if (cr !== crlf || (crlf > 0 && lf !== crlf)) return 'Mixed line endings, so it opens read-only.';
  try {
    await access(real, constants.W_OK);
  } catch {
    return 'Read-only on disk.';
  }
  // A save replaces the file, so its folder must take a new entry too.
  try {
    await access(dirname(real), constants.W_OK);
  } catch {
    return 'Its folder is read-only on disk.';
  }
  return null;
}

/**
 * Saves text to an existing file of the checkout, only if the file still holds the bytes that
 * `version` names, so an agent's write since the developer loaded it is never overwritten.
 * The new bytes go to a temporary file beside it with the same mode, then replace it whole.
 */
export async function writeWorkspaceFile(
  root: string,
  path: string,
  text: string,
  version: string,
): Promise<FileSave> {
  let real: string;
  try {
    real = await resolveInside(root, path);
  } catch (error) {
    // A file removed since it was read is a change on disk like any other.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { kind: 'conflict' };
    throw error;
  }
  const bytes = Buffer.from(text, 'utf8');
  if (bytes.length > readLimit) throw new Error(`${path} is too large to save here.`);
  const stats = await stat(real);
  if (!stats.isFile()) throw new Error(`${path} is not a file.`);
  const unchanged = async () => {
    try {
      return versionOf(await readFile(real)) === version;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw error;
    }
  };
  if (!(await unchanged())) return { kind: 'conflict' };
  try {
    await access(real, constants.W_OK);
  } catch {
    throw new Error(`${path} is read-only on disk.`);
  }

  const temporary = join(
    dirname(real),
    `.${basename(real)}.${randomBytes(6).toString('hex')}.disnodo`,
  );
  const handle = await open(temporary, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(bytes);
      // The mode is set after creation, so the umask cannot narrow it.
      await handle.chmod(stats.mode & 0o7777);
      await handle.chown(stats.uid, stats.gid).catch(() => undefined);
      await handle.sync();
    } finally {
      await handle.close();
    }
    // Checked again just before the swap, so the window for an unseen write stays tiny.
    if (!(await unchanged())) {
      await rm(temporary, { force: true });
      return { kind: 'conflict' };
    }
    await rename(temporary, real);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
  return { kind: 'saved', version: versionOf(bytes) };
}
