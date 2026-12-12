import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  nameRefusals,
  workspaceNameLimit,
  type CheckoutState,
  type WorkspaceId,
  type WorkspaceRequest,
} from '@shared/workspace';
import type { Catalog, WorkspaceRecord } from './catalog';
import { WorkspaceError } from './errors';

export function standaloneFolder(root: string, { id, path }: WorkspaceRecord): CheckoutState {
  if (path !== join(root, id)) return { kind: 'missing' };
  try {
    return lstatSync(root).isDirectory() && lstatSync(path).isDirectory()
      ? { kind: 'ready', branch: null }
      : { kind: 'missing' };
  } catch (error) {
    return { kind: (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'unknown' };
  }
}

export function createStandalone(
  root: string,
  catalog: Catalog,
  request: WorkspaceRequest,
): WorkspaceRecord {
  const name = request.name.trim();
  if (name === '') throw new WorkspaceError(nameRefusals.empty);
  if (request.branch) throw new WorkspaceError('A branch needs a project.');
  mkdirSync(root, { recursive: true, mode: 0o700 });
  if (!lstatSync(root).isDirectory())
    throw new WorkspaceError('The tasks folder has been replaced.');

  const id = randomUUID() as WorkspaceId;
  const path = join(root, id);
  const named = request.named ?? true;
  mkdirSync(path, { mode: 0o700 });
  try {
    for (let count = 0; count < 20; count++) {
      const record: WorkspaceRecord = {
        id,
        projectId: null,
        branch: null,
        baseCommit: null,
        name: count === 0 ? name : `${name.slice(0, workspaceNameLimit - 4)} ${count + 1}`,
        path,
        createdAt: Date.now(),
        archivedAt: null,
        setupFingerprint: null,
        named,
      };
      if (catalog.insertWorkspace(record)) return record;
      if (named) throw new WorkspaceError(`A task named ${name} already exists without a project.`);
    }
    throw new WorkspaceError(`No free name was found for ${name}. Give the task another name.`);
  } catch (error) {
    // Roll back our empty folder only.
    try {
      rmdirSync(path);
    } catch {
      // If someone added work to the folder, keep it.
    }
    throw error;
  }
}
