import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../storage/database';
import { listen } from './fixture';
import { PortLeases } from './leases';
import { isPortFree } from './ports';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'disnodo-leases-'));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

/** Below the ephemeral range, and clear of the default leases and environment.test.ts. */
const firstPort = 28_000 + Math.floor(Math.random() * 90) * 20;

describe('port probe', () => {
  it('sees listeners on every local address', async () => {
    for (const host of ['127.0.0.1', '::1', '0.0.0.0', '::']) {
      const port = firstPort + 10;
      const server = await listen(port, host);
      expect(await isPortFree(port)).toBe(false);
      await new Promise((resolve) => server.close(resolve));
      expect(await isPortFree(port)).toBe(true);
    }
  });
});

describe('port leases', () => {
  it('leases default ports outside the ranges systems assign to outbound connections', async () => {
    const db = openDatabase(':memory:');
    cleanups.push(() => {
      db.close();
    });
    const leases = new PortLeases(db, { busyPorts: () => Promise.resolve([]) });
    const ports: number[] = [];
    const allocateAll = async () => {
      for (let id = 0; ; id++) ports.push(...(await leases.allocate(`workspace-${id}`)).ports);
    };
    await expect(allocateAll()).rejects.toThrow(/No free block/);
    expect(ports.length).toBeGreaterThan(1_000);
    // Linux's default ephemeral range, then the one macOS and Windows use.
    for (const [low, high] of [
      [32_768, 60_999],
      [49_152, 65_535],
    ] as const) {
      expect(ports.filter((port) => port >= low && port <= high)).toEqual([]);
    }
    const commonDevelopmentPorts = [3000, 4200, 5173, 5432, 6379, 8080, 9229, 24678, 27017];
    expect(ports.filter((port) => commonDevelopmentPorts.includes(port))).toEqual([]);
    expect(Math.min(...ports)).toBeGreaterThanOrEqual(10_000);
  });

  it('skips blocks with an occupied port and never overlaps under concurrent allocation', async () => {
    const db = openDatabase(':memory:');
    cleanups.push(() => {
      db.close();
    });
    const leases = new PortLeases(db, { firstPort, blockSize: 4, blockCount: 30 });
    const occupied = await listen(firstPort + 2);
    cleanups.push(() => new Promise((resolve) => occupied.close(resolve)));

    const ids = Array.from({ length: 12 }, (_, index) => `workspace-${index}`);
    const allocated = await Promise.all(ids.map((id) => leases.allocate(id)));
    const ports = allocated.flatMap((lease) => lease.ports);
    expect(new Set(ports).size).toBe(ports.length);
    expect(ports).not.toContain(firstPort + 2);
    expect(ports.every((port) => port >= firstPort + 4)).toBe(true);

    // Allocation is idempotent per workspace, even when requested concurrently.
    const again = await Promise.all([
      leases.allocate('workspace-0'),
      leases.allocate('workspace-0'),
    ]);
    expect(again).toEqual([allocated[0], allocated[0]]);
  });

  it('never probes ports leased to another workspace, whose service may be binding them', async () => {
    const db = openDatabase(':memory:');
    cleanups.push(() => {
      db.close();
    });
    const probed: number[] = [];
    const leases = new PortLeases(db, {
      firstPort,
      blockSize: 4,
      busyPorts: (ports) => {
        probed.push(...ports);
        return Promise.resolve([]);
      },
    });
    const a = await leases.allocate('a');
    probed.length = 0;
    await leases.allocate('b');
    expect(probed.some((port) => a.ports.includes(port))).toBe(false);
  });

  it('persists leases and releases those of workspaces that no longer exist', async () => {
    const file = join(await tempDir(), 'state.sqlite');
    const first = openDatabase(file);
    const leases = new PortLeases(first, { firstPort, blockSize: 4 });
    const a = await leases.allocate('a');
    const b = await leases.allocate('b');
    first.close();

    const reopened = openDatabase(file);
    cleanups.push(() => {
      reopened.close();
    });
    const restored = new PortLeases(reopened, { firstPort, blockSize: 4 });
    expect(restored.list()).toEqual([a, b]);
    expect(restored.reconcile(new Set(['a']))).toEqual(['b']);
    expect(restored.list()).toEqual([a]);
  });
});

describe('state database', () => {
  it('refuses a damaged file and leaves it untouched', async () => {
    const file = join(await tempDir(), 'state.sqlite');
    const garbage = Buffer.from('not a database, but someone’s data'.repeat(200));
    await writeFile(file, garbage);
    expect(() => openDatabase(file)).toThrow();
    expect(await readFile(file)).toEqual(garbage);
  });

  it('lets two processes create the same fresh file at once', async () => {
    const file = join(await tempDir(), 'state.sqlite');
    // While this holds the write lock, both processes read the empty schema and then wait.
    const holder = new DatabaseSync(file);
    holder.exec('BEGIN IMMEDIATE');
    const source = `
      const { openDatabase } = await import(process.argv[1]);
      console.log('opening');
      try {
        openDatabase(process.argv[2]).close();
        console.log('opened');
      } catch (error) {
        console.log(error.message);
      }`;
    const module = new URL('../storage/database.ts', import.meta.url).href;
    const opens = [0, 1].map(() => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', source, module, file]);
      let output = '';
      child.stdout.setEncoding('utf8').on('data', (chunk: string) => (output += chunk));
      const closed = new Promise((resolve) => child.once('close', resolve));
      const opening = (async () => {
        while (!output.includes('opening') && child.exitCode === null) await delay(10);
      })();
      return { opening, outcome: closed.then(() => output.trim().split('\n').at(-1)) };
    });
    try {
      await Promise.all(opens.map(({ opening }) => opening));
      await delay(150);
    } finally {
      holder.exec('ROLLBACK');
      holder.close();
    }
    expect(await Promise.all(opens.map(({ outcome }) => outcome))).toEqual(['opened', 'opened']);
  });

  it('keeps a copy of existing state before migrating it', async () => {
    const file = join(await tempDir(), 'state.sqlite');
    // The first released schema, as an earlier version left it on disk.
    const earlier = new DatabaseSync(file);
    earlier.exec(`
      CREATE TABLE port_leases (
        workspace_id TEXT PRIMARY KEY,
        block INTEGER NOT NULL UNIQUE,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE recipe_approvals (
        project_id TEXT NOT NULL,
        fingerprint TEXT NOT NULL,
        approved_at INTEGER NOT NULL,
        PRIMARY KEY (project_id, fingerprint)
      );
      INSERT INTO port_leases VALUES ('w1', 3, 1);
      PRAGMA user_version = 1;`);
    earlier.close();
    const read = (path: string) => {
      const db = new DatabaseSync(path, { readOnly: true });
      try {
        return {
          schema: db.prepare('PRAGMA user_version').get()?.['user_version'],
          leases: db.prepare('SELECT workspace_id, block FROM port_leases').all(),
        };
      } finally {
        db.close();
      }
    };

    openDatabase(file).close();

    const lease = { workspace_id: 'w1', block: 3 };
    expect(read(`${file}.schema-1.bak`)).toEqual({ schema: 1, leases: [lease] });
    const migrated = read(file);
    expect(migrated.schema).toBeGreaterThan(1);
    expect(migrated.leases).toEqual([lease]);
  });

  it('refuses state written by a newer version', async () => {
    const file = join(await tempDir(), 'state.sqlite');
    const db = openDatabase(file);
    db.exec('PRAGMA user_version = 999');
    db.close();
    expect(() => openDatabase(file)).toThrow(/schema 999/);
  });
});
