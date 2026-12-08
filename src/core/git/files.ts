import type { FileContent, WorkspaceFiles } from '@shared/workspace';
import { open, realpath } from 'node:fs/promises';
import { isAbsolute, join, normalize, sep } from 'node:path';
import { isWithin } from '../environment/files';
import { git } from './git';

/** Paths sent to the window; a checkout with more lists this many. */
const fileLimit = 20_000;
/** Bytes read to show a file; a larger one is named, not shown. */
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
 * Reads a file of the checkout to show it. The path must stay inside the checkout once every
 * symlink is resolved, so the window cannot read anything else on disk through it.
 */
export async function readWorkspaceFile(root: string, path: string): Promise<FileContent> {
  const normalized = normalize(path);
  if (isAbsolute(path) || normalized === '..' || normalized.startsWith(`..${sep}`)) {
    throw new Error(`${path} is not inside the workspace.`);
  }
  const base = await realpath(root);
  const real = await realpath(join(base, normalized));
  if (!isWithin(base, real)) throw new Error(`${path} is not inside the workspace.`);
  const handle = await open(real, 'r');
  try {
    const stats = await handle.stat();
    if (!stats.isFile()) throw new Error(`${path} is not a file.`);
    if (stats.size > readLimit) return { kind: 'too-large', size: stats.size };
    const buffer = Buffer.alloc(stats.size);
    const { bytesRead } = await handle.read(buffer, 0, stats.size, 0);
    const bytes = buffer.subarray(0, bytesRead);
    if (bytes.subarray(0, binaryProbe).includes(0)) return { kind: 'binary' };
    return { kind: 'text', text: bytes.toString('utf8') };
  } finally {
    await handle.close();
  }
}
