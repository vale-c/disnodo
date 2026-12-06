import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import type { Server } from 'node:net';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, describe, expect, it } from 'vitest';
import { git } from '../git/git';
import { openDatabase } from '../storage/database';
import { WorkspaceEnvironment } from './environment';
import { createFixture, fixtureRecipe, gitEnv, hashFile, listen, type Fixture } from './fixture';
import { PortLeases } from './leases';
import { isPortFree } from './ports';
import { loadRecipe, RecipeApprovals, type Recipe } from './recipe';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/**
 * Below the ephemeral range, so outbound connections never occupy it, and
 * clear of the default leases and of leases.test.ts.
 */
const firstPort = 22_000 + Math.floor(Math.random() * 90) * 20;

async function setUp(recipe: Recipe = fixtureRecipe) {
  const fixture = await createFixture();
  cleanups.push(() => fixture.remove());
  await fixture.writeRecipe(recipe);
  const db = openDatabase(':memory:');
  cleanups.push(() => {
    db.close();
  });
  const leases = new PortLeases(db, { firstPort, blockSize: 4, blockCount: 50 });
  const approvals = new RecipeApprovals(db);
  return { fixture, db, leases, approvals };
}

async function environmentFor(
  {
    fixture,
    leases,
    approvals,
  }: { fixture: Fixture; leases: PortLeases; approvals: RecipeApprovals },
  name: string,
) {
  const workspaceRoot = await fixture.worktree(name);
  const loaded = (await loadRecipe(fixture.project))!;
  const environment = new WorkspaceEnvironment({
    projectRoot: fixture.project,
    workspaceRoot,
    recipe: approvals.approve('project', loaded),
    lease: await leases.allocate(name),
    baseEnv: { PATH: process.env['PATH'] ?? '/usr/bin:/bin' },
  });
  cleanups.push(() => environment.stop());
  return { environment, workspaceRoot, lease: leases.get(name)! };
}

async function fetchService(port: number): Promise<{ cwd: string; port: number; secret: string }> {
  const deadline = Date.now() + 10_000;
  for (;;) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/`);
      return (await response.json()) as { cwd: string; port: number; secret: string };
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
}

describe('workspace environments', { timeout: 30_000 }, () => {
  it('runs each worktree’s service on its own leased ports', async () => {
    const context = await setUp();
    const a = await environmentFor(context, 'workspace-a');
    const b = await environmentFor(context, 'workspace-b');
    expect(a.lease.ports.some((port) => b.lease.ports.includes(port))).toBe(false);

    for (const { environment } of [a, b]) {
      expect(await environment.setup()).toEqual({
        kind: 'ready',
        files: { copied: ['.env'], skipped: [] },
      });
      expect(await environment.start()).toEqual({ kind: 'started' });
    }
    expect(await fetchService(a.lease.ports[0]!)).toEqual({
      cwd: a.workspaceRoot,
      port: a.lease.ports[0],
      secret: 'fixture-secret',
    });
    expect((await fetchService(b.lease.ports[0]!)).cwd).toBe(b.workspaceRoot);
    expect(await readFile(join(a.workspaceRoot, 'setup.marker'), 'utf8')).toBe('setup-ran\n');

    for (const { environment, lease } of [a, b]) {
      expect(await environment.stop()).toEqual({ kind: 'stopped', escalated: false });
      expect(await isPortFree(lease.ports[0]!)).toBe(true);
    }
  });

  it('reports a port conflict and leaves the other listener alone', async () => {
    const context = await setUp();
    const { environment, lease } = await environmentFor(context, 'workspace-a');
    const other: Server = await listen(lease.ports[0]!);
    cleanups.push(() => new Promise((resolve) => other.close(resolve)));

    expect(await environment.start()).toEqual({ kind: 'port-conflict', ports: [lease.ports[0]] });
    expect(environment.service).toBeUndefined();
    expect(other.listening).toBe(true);
  });

  it('reports a failed setup with its output and succeeds when retried after a fix', async () => {
    const context = await setUp({ ...fixtureRecipe, setup: 'echo setup-broke >&2; exit 3' });
    const { environment } = await environmentFor(context, 'workspace-a');
    const failed = await environment.setup();
    expect(failed).toMatchObject({ kind: 'failed', exit: { code: 3, signal: null } });
    expect(failed.kind === 'failed' && failed.output).toContain('setup-broke');

    await context.fixture.writeRecipe(fixtureRecipe);
    const loaded = (await loadRecipe(context.fixture.project))!;
    expect(context.approvals.approved('project', loaded)).toBeUndefined();
    const fixed = new WorkspaceEnvironment({
      projectRoot: context.fixture.project,
      workspaceRoot: join(context.fixture.root, 'workspace-a'),
      recipe: context.approvals.approve('project', loaded),
      lease: context.leases.get('workspace-a')!,
      baseEnv: { PATH: process.env['PATH'] ?? '/usr/bin:/bin' },
    });
    // The first attempt already copied .env; the retry keeps that copy.
    expect(await fixed.setup()).toEqual({
      kind: 'ready',
      files: { copied: [], skipped: ['.env'] },
    });
  });

  it('leaves no processes behind from setup, cancelled setup or repeated stops', async () => {
    const context = await setUp({
      ...fixtureRecipe,
      setup: 'sleep 30 & echo $! > background.marker',
    });
    const { environment, workspaceRoot, lease } = await environmentFor(context, 'workspace-a');
    const pidIn = async (file: string) => Number(await readFile(join(workspaceRoot, file), 'utf8'));
    expect(await environment.setup()).toMatchObject({ kind: 'ready' });
    expect(isAlive(await pidIn('background.marker'))).toBe(false);

    await context.fixture.writeRecipe({
      ...fixtureRecipe,
      setup: 'echo $$ > slow.marker; sleep 30',
    });
    const slow = new WorkspaceEnvironment({
      projectRoot: context.fixture.project,
      workspaceRoot: join(context.fixture.root, 'workspace-a'),
      recipe: context.approvals.approve('project', (await loadRecipe(context.fixture.project))!),
      lease,
      baseEnv: { PATH: process.env['PATH'] ?? '/usr/bin:/bin' },
    });
    const cancel = new AbortController();
    setTimeout(() => {
      cancel.abort();
    }, 200);
    expect(await slow.setup(cancel.signal)).toEqual({ kind: 'cancelled' });
    expect(isAlive(await pidIn('slow.marker'))).toBe(false);

    for (let cycle = 0; cycle < 3; cycle++) {
      expect(await Promise.all([environment.start(), environment.start()])).toEqual([
        { kind: 'started' },
        { kind: 'already-running' },
      ]);
      const group = environment.service!.group;
      await fetchService(lease.ports[0]!);
      expect(await environment.stop()).toEqual({ kind: 'stopped', escalated: false });
      expect(groupAlive(group)).toBe(false);
      expect(await isPortFree(lease.ports[0]!)).toBe(true);
    }
    expect(await environment.stop()).toEqual({ kind: 'stopped', escalated: false });
  });

  it('cancels setup when the cancel arrives while approved files are copied', async () => {
    const context = await setUp({ ...fixtureRecipe, setup: 'echo ran > ran.marker' });
    const { environment, workspaceRoot } = await environmentFor(context, 'workspace-a');
    const cancel = new AbortController();
    const setup = environment.setup(cancel.signal);
    // Setup has started and is waiting on the file system, not yet on the command.
    setImmediate(() => {
      cancel.abort();
    });
    expect(await setup).toEqual({ kind: 'cancelled' });
    expect(existsSync(join(workspaceRoot, 'ran.marker'))).toBe(false);
  });

  it('runs overlapping setups one at a time', async () => {
    const context = await setUp({
      ...fixtureRecipe,
      setup: 'echo start >> runs.log; sleep 0.3; echo end >> runs.log',
      files: ['.env', 'config/local.json'],
    });
    await mkdir(join(context.fixture.project, 'config'));
    await writeFile(join(context.fixture.project, 'config', 'local.json'), '{}\n');
    const { environment, workspaceRoot } = await environmentFor(context, 'workspace-a');
    expect(await Promise.allSettled([environment.setup(), environment.setup()])).toEqual([
      {
        status: 'fulfilled',
        value: { kind: 'ready', files: { copied: ['.env', 'config/local.json'], skipped: [] } },
      },
      {
        status: 'fulfilled',
        value: { kind: 'ready', files: { copied: [], skipped: ['.env', 'config/local.json'] } },
      },
    ]);
    expect(await readFile(join(workspaceRoot, 'runs.log'), 'utf8')).toBe(
      'start\nend\nstart\nend\n',
    );
  });

  it('stops only after a running setup has finished', async () => {
    const context = await setUp({ ...fixtureRecipe, setup: 'sleep 0.5; echo done > setup.marker' });
    const { environment, workspaceRoot } = await environmentFor(context, 'workspace-a');
    const setup = environment.setup();
    expect(await environment.stop()).toEqual({ kind: 'stopped', escalated: false });
    expect(existsSync(join(workspaceRoot, 'setup.marker'))).toBe(true);
    expect(await setup).toMatchObject({ kind: 'ready' });
  });

  it('keeps reporting ports a stopped service left bound until they are free', async () => {
    const context = await setUp({ ...fixtureRecipe, run: `"${process.execPath}" escape.mjs` });
    const { environment, workspaceRoot, lease } = await environmentFor(context, 'workspace-a');
    // Starts the server in a session of its own, outside the service's process group.
    await writeFile(
      join(workspaceRoot, 'escape.mjs'),
      `import { spawn } from 'node:child_process';
       import { writeFileSync } from 'node:fs';
       const server = spawn(process.execPath, ['server.mjs'], { detached: true, stdio: 'ignore' });
       writeFileSync('escaped.pid', String(server.pid));
       server.unref();`,
    );
    expect(await environment.setup()).toMatchObject({ kind: 'ready' });
    expect(await environment.start()).toEqual({ kind: 'started' });
    const port = lease.ports[0]!;
    await fetchService(port);
    const escaped = Number(await readFile(join(workspaceRoot, 'escaped.pid'), 'utf8'));
    const killEscaped = () => {
      if (isAlive(escaped)) process.kill(escaped, 'SIGTERM');
    };
    cleanups.push(killEscaped);

    const stillBound = { kind: 'ports-still-bound', ports: [port] };
    expect(await environment.stop()).toEqual(stillBound);
    expect(await environment.stop()).toEqual(stillBound);
    expect(await environment.start()).toEqual({ kind: 'port-conflict', ports: [port] });
    expect(await environment.stop()).toEqual(stillBound);

    killEscaped();
    const deadline = Date.now() + 5_000;
    while (!(await isPortFree(port)) && Date.now() < deadline) await delay(25);
    expect(await environment.stop()).toEqual({ kind: 'stopped', escalated: false });
  });

  it('preserves staged, unstaged, untracked and ignored files across setup, start and stop', async () => {
    const context = await setUp();
    const { environment, workspaceRoot, lease } = await environmentFor(context, 'workspace-a');
    expect(await environment.setup()).toMatchObject({ kind: 'ready' });
    await writeFile(join(workspaceRoot, 'README.md'), 'staged edit\n');
    await git(['add', 'README.md'], { cwd: workspaceRoot, env: gitEnv });
    await writeFile(
      join(workspaceRoot, 'server.mjs'),
      (await readFile(join(workspaceRoot, 'server.mjs'), 'utf8')) + '// unstaged\n',
    );
    await writeFile(join(workspaceRoot, 'notes.txt'), 'untracked\n');
    await writeFile(join(workspaceRoot, '.env'), 'edited-secret\n');

    const snapshot = async () => ({
      status: await git(['status', '--porcelain=v1', '--ignored', '-z'], {
        cwd: workspaceRoot,
        env: gitEnv,
      }),
      hashes: await Promise.all(
        ['README.md', 'server.mjs', 'notes.txt', '.env'].map((file) =>
          hashFile(join(workspaceRoot, file)),
        ),
      ),
    });
    const before = await snapshot();

    expect(await environment.setup()).toEqual({
      kind: 'ready',
      files: { copied: [], skipped: ['.env'] },
    });
    for (let cycle = 0; cycle < 2; cycle++) {
      await environment.start();
      await fetchService(lease.ports[0]!);
      await environment.stop();
    }
    expect(await snapshot()).toEqual(before);
    await expect(context.fixture.worktree('workspace-a')).rejects.toThrow();
    expect(await snapshot()).toEqual(before);
  });
});

function groupAlive(group: number): boolean {
  return isAlive(-group);
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
