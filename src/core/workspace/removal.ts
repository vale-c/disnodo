import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readlink, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { git, listWorktrees, type WorktreeEntry } from '../git/git';
import type { ProjectRecord, WorkspaceRecord } from './catalog';
import { WorkspaceError } from './errors';

/** Deletion acts on no folder Git does not list. */
export async function worktreeEntry(
  record: WorkspaceRecord,
  project: ProjectRecord,
  env: NodeJS.ProcessEnv,
): Promise<WorktreeEntry> {
  const worktrees = await listWorktrees(project.root, env);
  const path = await realpath(record.path);
  const entry = worktrees.find((found) => found.path === path);
  if (!entry || entry.path === project.root) {
    throw new WorkspaceError(
      `Git does not list ${record.path} as a worktree of ${project.name}, so Disnodo will not delete it.`,
    );
  }
  return entry;
}

/** Fingerprinted with file contents so a further edit shows. */
export async function changeState(
  path: string,
  env: NodeJS.ProcessEnv,
): Promise<{ changes: string[]; fingerprint: string }> {
  const output = await git(['status', '--porcelain=v1', '-z', '--untracked-files=all'], {
    cwd: path,
    env: env,
  });
  const changes: string[] = [];
  const fields = output.split('\0');
  for (let index = 0; index < fields.length; index++) {
    const field = fields[index] ?? '';
    if (field === '') continue;
    changes.push(field);
    // A rename or copy is followed by the path it came from.
    if (field.startsWith('R') || field.startsWith('C')) index++;
  }
  const hash = createHash('sha256');
  for (const change of changes) {
    hash.update(`${change}\0${await contentFingerprint(join(path, change.slice(3)))}\0`);
  }
  return { changes, fingerprint: hash.digest('hex') };
}

async function contentFingerprint(path: string): Promise<string> {
  const stats = await lstat(path).catch(() => null);
  if (!stats) return 'missing';
  if (stats.isSymbolicLink()) return `link ${await readlink(path)}`;
  if (!stats.isFile()) return `other ${stats.mode}`;
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return `file ${stats.mode} ${hash.digest('hex')}`;
}
