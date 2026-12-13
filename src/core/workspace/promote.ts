import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, readdir, realpath } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { nameRefusals, workspaceSlug } from '@shared/workspace';
import { isWithin } from '../environment/files';
import { addWorktree, AlreadyExists, git, removeClaimed } from '../git/git';
import type { Catalog, ProjectRecord, WorkspaceRecord } from './catalog';
import { WorkspaceError } from './errors';
import { observeCheckouts } from './repository';

export const numberedSlug = (slug: string, count: number) =>
  count === 0 ? slug : `${slug.slice(0, 50).replace(/[-.]+$/, '')}-${String(count + 1)}`;

type WorktreeRecord = Extract<WorkspaceRecord, { projectId: string }>;

export async function promoteWorkspace(
  catalog: Catalog,
  source: WorkspaceRecord,
  project: ProjectRecord,
  workspacesRoot: string,
  env: NodeJS.ProcessEnv,
  stopTerminals: () => Promise<void>,
): Promise<WorktreeRecord> {
  const taken = () => new WorkspaceError(nameRefusals.taken(project.name, source.name));
  const checkDestination = () => {
    if (!catalog.project(project.id))
      throw new WorkspaceError('The destination project was removed.');
    if (
      catalog
        .workspaces()
        .some(({ projectId, name }) => projectId === project.id && name === source.name)
    )
      throw taken();
  };
  checkDestination();

  if (
    !(await lstat(dirname(source.path))).isDirectory() ||
    !(await lstat(source.path)).isDirectory()
  )
    throw new WorkspaceError('The original task folder was replaced.');
  const origin = await realpath(source.path);
  if (isWithin(origin, project.root))
    throw new WorkspaceError('The destination repository is inside the original task folder.');
  const baseCommit = (
    await git(['rev-parse', '--verify', 'HEAD^{commit}'], {
      cwd: project.root,
      env,
    })
  ).trim();
  const slug = workspaceSlug(source.name) || 'task';
  for (let count = 0; count < 20; count++) {
    const branch = numberedSlug(slug, count);
    const target = join(workspacesRoot, project.name, branch);
    const records = catalog.workspaces();
    if (
      records.some(
        (record) =>
          record.path === target || (record.projectId === project.id && record.branch === branch),
      )
    )
      continue;
    try {
      await addWorktree(project.root, target, branch, { base: baseCommit, env });
    } catch (error) {
      if (error instanceof AlreadyExists) continue;
      throw error;
    }

    let path = target;
    try {
      path = await realpath(target);
      if (isWithin(origin, path) || isWithin(path, origin))
        throw new WorkspaceError('The original task folder and the new checkout overlap.');
      await filesToCopy(origin, path);
      await stopTerminals();
      checkDestination();
      const entries = await filesToCopy(origin, path);
      for (const { relative, directory } of entries) {
        const destination = join(path, relative);
        await requireDirectory(dirname(destination));
        if (directory) await mkdir(destination);
        else {
          const file = join(origin, relative);
          await requireDirectory(dirname(file));
          if (!(await lstat(file)).isFile())
            throw new WorkspaceError(`The task file at ${relative} changed during the move.`);
          await copyFile(file, destination, constants.COPYFILE_EXCL);
        }
      }
      const checkout = (await observeCheckouts(project.root, [target], env)).get(target);
      if (
        checkout?.kind !== 'ready' ||
        checkout.branch !== branch ||
        (await realpath(target)) !== path
      )
        throw new WorkspaceError('The destination checkout changed during the move.');
      const record = { ...source, projectId: project.id, branch, baseCommit, path: target };
      if (!catalog.project(project.id))
        throw new WorkspaceError('The destination project was removed.');
      if (!catalog.promoteWorkspace(record)) throw taken();
      return record;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const cleaned = await removeClaimed(project.root, path, branch, baseCommit, env).then(
        () => true,
        () => false,
      );
      const recovery = cleaned ? '' : ` Check the new checkout at ${path} before retrying.`;
      throw new WorkspaceError(
        `${message} The original task is still at ${source.path}.${recovery}`,
        {
          cause: error,
        },
      );
    }
  }
  throw new WorkspaceError(`No free branch and folder were found for ${source.name}.`);
}

interface CopyEntry {
  readonly relative: string;
  readonly directory: boolean;
}

async function requireDirectory(path: string): Promise<void> {
  if ((await realpath(path)) !== path || !(await lstat(path)).isDirectory())
    throw new WorkspaceError(`The folder at ${path} changed during the move.`);
}

async function filesToCopy(source: string, target: string): Promise<CopyEntry[]> {
  const entries: CopyEntry[] = [];
  await requireDirectory(target);
  const walk = async (parent: string, newDirectory: boolean) => {
    const folder = join(source, parent);
    await requireDirectory(folder);
    const names = await readdir(folder);
    if (
      names.some((name) => name.toLowerCase() === '.git') ||
      (names.includes('HEAD') && names.includes('objects') && names.includes('refs'))
    ) {
      throw new WorkspaceError(`The task contains a Git repository at ${parent || '.'}.`);
    }
    for (const name of names) {
      const relative = join(parent, name);
      const from = await lstat(join(source, relative));
      const directory = from.isDirectory();
      if (!directory && !from.isFile()) {
        throw new WorkspaceError(`The task contains a link or special file at ${relative}.`);
      }
      const to = newDirectory
        ? undefined
        : await lstat(join(target, relative)).catch((error: unknown) => {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
            return undefined;
          });
      if (to && (!directory || !to.isDirectory())) {
        throw new WorkspaceError(`The project already has an entry at ${relative}.`);
      }
      if (!to) entries.push({ relative, directory });
      if (directory) await walk(relative, !to);
    }
  };
  await walk('', false);
  return entries;
}
