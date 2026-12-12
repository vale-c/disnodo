import { join } from 'node:path';
import { afterEach } from 'vitest';
import type { WorkspaceId, WorkspaceInfo } from '@shared/workspace';
import { createFixture, gitEnv, type Fixture } from '../environment/fixture';
import { openDatabase } from '../storage/database';
import { WorkspaceManager, type WorkspaceManagerOptions } from './manager';

export const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

type Overrides = Partial<Omit<WorkspaceManagerOptions, 'db'>>;

export async function setUp(database = ':memory:', overrides: Overrides = {}) {
  const fixture = await createFixture();
  cleanups.push(() => fixture.remove());
  return { fixture, ...open(fixture, database, overrides) };
}

export function open(fixture: Fixture, database: string, overrides: Overrides = {}) {
  const db = openDatabase(database);
  const manager = new WorkspaceManager({
    db,
    workspacesRoot: join(fixture.root, 'workspaces'),
    standaloneRoot: join(fixture.root, 'tasks'),
    home: join(fixture.root, 'home'),
    environment: Promise.resolve(gitEnv),
    ...overrides,
  });
  cleanups.push(async () => {
    await manager.shutdown();
    db.close();
  });
  return { db, manager };
}

export async function workspace(
  manager: WorkspaceManager,
  id: WorkspaceId,
): Promise<WorkspaceInfo> {
  const found = (await manager.workspaces()).find((info) => info.id === id);
  if (!found) throw new Error(`No workspace ${id}`);
  return found;
}
