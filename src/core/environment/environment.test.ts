import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { Server } from 'node:net';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { git } from '../git/git';
import { openDatabase } from '../storage/database';
import { WorkspaceEnvironment, type EnvironmentSpec } from './environment';
import {
  createFixture,
  findFreePort,
  fixtureRecipe,
  gitEnv,
  hashFile,
  isAlive,
  listen,
  type Fixture,
} from './fixture';
import { isPortFree, PortBlocks, preferredPorts } from './ports';
import { readRecipeFile, RecipeApprovals, type Recipe } from './recipe';

const aTimestamp = expect.any(Number) as number;

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function setUp(recipe: Recipe = fixtureRecipe) {
  const fixture = await createFixture();
  cleanups.push(() => fixture.remove());
  await fixture.writeRecipe(recipe);
  const db = openDatabase(':memory:');
  cleanups.push(() => {
    db.close();
  });
  const approvals = new RecipeApprovals(db);
  return { fixture, db, portBlocks: new PortBlocks(), approvals };
}

async function environmentFor(
  { fixture, portBlocks }: { fixture: Fixture; portBlocks: PortBlocks },
  name: string,
  options: Partial<Pick<EnvironmentSpec, 'workspaceId' | 'onSetupReady' | 'onChange'>> = {},
) {
  const workspaceRoot = await fixture.worktree(name);
  const environment = new WorkspaceEnvironment({
    workspaceId: randomUUID(),
    projectRoot: fixture.project,
    workspaceRoot,
    portBlocks,
    baseEnv: { PATH: process.env['PATH'] ?? '/usr/bin:/bin' },
    ...options,
  });
  cleanups.push(() => environment.stop());
  return { environment, workspaceRoot };
}

/** Two workspace IDs whose services prefer the same ports. */
function collidingIds(): [string, string] {
  const seen = new Map<number, string>();
  for (;;) {
    const id = randomUUID();
    const [port = 0] = preferredPorts(id);
    const other = seen.get(port);
    if (other) return [other, id];
    seen.set(port, id);
  }
}

async function approved({ fixture, approvals }: { fixture: Fixture; approvals: RecipeApprovals }) {
  return approvals.approve('project', (await readRecipeFile(fixture.project)).loaded!);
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
  it('runs each worktree’s service on its own ports, even when both prefer the same ones', async () => {
    const context = await setUp();
    const [first, second] = collidingIds();
    const a = await environmentFor(context, 'workspace-a', { workspaceId: first });
    const b = await environmentFor(context, 'workspace-b', { workspaceId: second });
    expect(a.environment.ports).toEqual(b.environment.ports);

    const recipe = await approved(context);
    for (const { environment } of [a, b]) {
      expect(await environment.setup(recipe)).toEqual({
        kind: 'ready',
        files: { copied: ['.env'], skipped: [] },
      });
    }
    // At once, so neither service holds its port yet when the other picks one.
    expect(await Promise.all([a.environment.start(recipe), b.environment.start(recipe)])).toEqual([
      { kind: 'started' },
      { kind: 'started' },
    ]);
    const [portA = 0, portB = 0] = [a.environment.ports[0], b.environment.ports[0]];
    expect(a.environment.ports.some((port) => b.environment.ports.includes(port))).toBe(false);
    expect(await fetchService(portA)).toEqual({
      cwd: a.workspaceRoot,
      port: portA,
      secret: 'fixture-secret',
    });
    expect(await fetchService(portB)).toMatchObject({ cwd: b.workspaceRoot, port: portB });
    expect(await readFile(join(a.workspaceRoot, 'setup.marker'), 'utf8')).toBe('setup-ran\n');

    for (const [{ environment }, port] of [
      [a, portA],
      [b, portB],
    ] as const) {
      expect(await environment.stop()).toEqual({ kind: 'stopped', escalated: false });
      expect(await isPortFree(port)).toBe(true);
    }
  });

  it('skips ports another program listens on, and leaves that program alone', async () => {
    const context = await setUp();
    const { environment } = await environmentFor(context, 'workspace-a');
    const preferred = environment.ports;
    const taken = preferred[3]!;
    const other: Server = await listen(taken);
    cleanups.push(() => new Promise((resolve) => other.close(resolve)));

    expect(await environment.start(await approved(context), { setupFirst: true })).toEqual({
      kind: 'started',
    });
    const [port = 0] = environment.ports;
    expect(port).not.toBe(preferred[0]);
    expect(environment.ports).not.toContain(taken);
    expect((await fetchService(port)).port).toBe(port);
    expect(await environment.stop()).toEqual({ kind: 'stopped', escalated: false });
    expect(other.listening).toBe(true);
    expect(await isPortFree(taken)).toBe(false);
  });

  it('reports a failed setup with its output and succeeds when retried after a fix', async () => {
    const context = await setUp({ ...fixtureRecipe, setup: 'echo setup-broke >&2; exit 3' });
    const { environment } = await environmentFor(context, 'workspace-a');
    const failed = await environment.setup(await approved(context));
    expect(failed).toEqual({ kind: 'failed' });
    expect(environment.state).toEqual({
      phase: 'setup-failed',
      since: aTimestamp,
      exit: { code: 3, signal: null },
    });
    expect(environment.output().text).toContain('setup-broke');

    await context.fixture.writeRecipe(fixtureRecipe);
    const loaded = (await readRecipeFile(context.fixture.project)).loaded!;
    expect(context.approvals.approved('project', loaded)).toBeUndefined();
    expect(await environment.setup(await approved(context))).toEqual({
      kind: 'ready',
      files: { copied: [], skipped: ['.env'] },
    });
    expect(environment.state).toEqual({ phase: 'idle' });
  });

  it('leaves no processes behind from setup, cancelled setup or repeated stops', async () => {
    const context = await setUp({
      ...fixtureRecipe,
      setup: 'sleep 30 & echo $! > background.marker',
    });
    const { environment, workspaceRoot } = await environmentFor(context, 'workspace-a');
    const pidIn = async (file: string) => Number(await readFile(join(workspaceRoot, file), 'utf8'));
    expect(await environment.setup(await approved(context))).toMatchObject({ kind: 'ready' });
    expect(isAlive(await pidIn('background.marker'))).toBe(false);

    await context.fixture.writeRecipe({
      ...fixtureRecipe,
      setup: 'echo $$ > slow.marker; sleep 30',
    });
    const slow = environment.setup(await approved(context));
    const deadline = Date.now() + 5_000;
    while (!existsSync(join(workspaceRoot, 'slow.marker')) && Date.now() < deadline)
      await delay(25);
    expect(await environment.stop()).toEqual({ kind: 'stopped', escalated: false });
    expect(await slow).toEqual({ kind: 'cancelled' });
    expect(isAlive(await pidIn('slow.marker'))).toBe(false);

    const recipe = await approved(context);
    for (let cycle = 0; cycle < 3; cycle++) {
      expect(await Promise.all([environment.start(recipe), environment.start(recipe)])).toEqual([
        { kind: 'started' },
        { kind: 'already-running' },
      ]);
      const group = environment.service!.group;
      const [port = 0] = environment.ports;
      await fetchService(port);
      expect(await environment.stop()).toEqual({ kind: 'stopped', escalated: false });
      expect(isAlive(-group)).toBe(false);
      expect(await isPortFree(port)).toBe(true);
    }
    expect(await environment.stop()).toEqual({ kind: 'stopped', escalated: false });
  });

  it('cancels setup when the stop arrives while approved files are copied', async () => {
    const context = await setUp({ ...fixtureRecipe, setup: 'echo ran > ran.marker' });
    const { environment, workspaceRoot } = await environmentFor(context, 'workspace-a');
    const setup = environment.setup(await approved(context));
    await new Promise(setImmediate);
    const stop = environment.stop();
    expect(await setup).toEqual({ kind: 'cancelled' });
    expect(await stop).toEqual({ kind: 'stopped', escalated: false });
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
    const recipe = await approved(context);
    expect(
      await Promise.allSettled([environment.setup(recipe), environment.setup(recipe)]),
    ).toEqual([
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

  it('cancels a running setup before it stops, so stopping never waits on setup', async () => {
    const context = await setUp({ ...fixtureRecipe, setup: 'sleep 5; echo done > setup.marker' });
    const ready = vi.fn();
    const { environment, workspaceRoot } = await environmentFor(context, 'workspace-a', {
      onSetupReady: ready,
    });
    const start = environment.start(await approved(context), { setupFirst: true });
    await expect.poll(() => environment.state.phase).toBe('setting-up');
    const began = Date.now();
    expect(await environment.stop()).toEqual({ kind: 'stopped', escalated: false });
    expect(Date.now() - began).toBeLessThan(2_000);
    expect(await start).toEqual({ kind: 'not-prepared', setup: { kind: 'cancelled' } });
    expect(existsSync(join(workspaceRoot, 'setup.marker'))).toBe(false);
    expect(environment.service).toBeUndefined();
    expect(ready).not.toHaveBeenCalled();
  });

  it('runs setup before starting when asked, and reports it ready once', async () => {
    const context = await setUp();
    const ready = vi.fn();
    const { environment } = await environmentFor(context, 'workspace-a', {
      onSetupReady: ready,
    });
    const recipe = await approved(context);
    expect(await environment.start(recipe, { setupFirst: true })).toEqual({ kind: 'started' });
    expect(ready).toHaveBeenCalledExactlyOnceWith(recipe);
    await expect
      .poll(() => environment.state, { timeout: 10_000 })
      .toMatchObject({ phase: 'running', page: { port: environment.ports[0] } });
    const { text } = environment.output();
    expect(text).toContain('Copied .env');
    expect(text).toContain(`$ ${fixtureRecipe.run}`);
  });

  it('refuses setup while the service runs, and leaves it running', async () => {
    const context = await setUp();
    const { environment } = await environmentFor(context, 'workspace-a');
    const recipe = await approved(context);
    await environment.start(recipe, { setupFirst: true });
    const running = { phase: 'running', page: { port: environment.ports[0] } };
    await expect.poll(() => environment.state, { timeout: 10_000 }).toMatchObject(running);
    expect(await environment.setup(recipe)).toEqual({ kind: 'service-running' });
    expect(environment.state).toMatchObject(running);
  });

  it('fails setup, rather than hanging in it, when its command cannot start', async () => {
    const context = await setUp({ ...fixtureRecipe, files: [] });
    const { environment, workspaceRoot } = await environmentFor(context, 'workspace-a');
    await rm(workspaceRoot, { recursive: true });
    await writeFile(workspaceRoot, '');
    expect(await environment.setup(await approved(context))).toEqual({ kind: 'failed' });
    expect(environment.state).toEqual({
      phase: 'setup-failed',
      since: aTimestamp,
      exit: null,
    });
  });

  it('finds the page on a port the service holds, even one outside its block', async () => {
    const context = await setUp({ ...fixtureRecipe, run: `"${process.execPath}" elsewhere.mjs` });
    const { environment, workspaceRoot } = await environmentFor(context, 'workspace-a');
    const elsewhere = await findFreePort();
    // Ignores PORT, as Vite does, and listens a moment later.
    await writeFile(
      join(workspaceRoot, 'elsewhere.mjs'),
      `import { createServer } from 'node:http';
       setTimeout(() => createServer((q, s) => s.end('mine')).listen(${elsewhere}, '127.0.0.1'), 400);`,
    );
    expect(await environment.start(await approved(context))).toEqual({ kind: 'started' });
    const foreign = createServer((_request, response) => response.end('foreign'));
    await new Promise<void>((resolve) =>
      foreign.listen(environment.ports[0], '127.0.0.1', resolve),
    );
    cleanups.push(() => new Promise((resolve) => foreign.close(resolve)));

    await expect
      .poll(() => environment.state, { timeout: 10_000 })
      .toMatchObject({ phase: 'running', page: { port: elsewhere } });
    expect(environment.state).toMatchObject({ page: { url: `http://localhost:${elsewhere}/` } });
  });

  it('moves the page to PORT once it answers, after another port of its block answered first', async () => {
    const context = await setUp({ ...fixtureRecipe, run: `"${process.execPath}" two.mjs` });
    const { environment, workspaceRoot } = await environmentFor(context, 'workspace-a');
    // As "concurrently api web": the API on the next port is up first.
    await writeFile(
      join(workspaceRoot, 'two.mjs'),
      `import { createServer } from 'node:http';
       const port = Number(process.env.PORT);
       createServer((q, s) => s.end('api')).listen(port + 1, '127.0.0.1');
       setTimeout(() => createServer((q, s) => s.end('web')).listen(port, '127.0.0.1'), 1_000);`,
    );
    expect(await environment.start(await approved(context))).toEqual({ kind: 'started' });
    await expect
      .poll(() => environment.state, { timeout: 10_000 })
      .toMatchObject({ phase: 'running', page: { port: environment.ports[1] } });
    await expect
      .poll(() => environment.state, { timeout: 10_000 })
      .toMatchObject({ phase: 'running', page: { port: environment.ports[0] } });
  });

  it('keeps a page outside the block when another port outside it answers later', async () => {
    const context = await setUp({ ...fixtureRecipe, run: `"${process.execPath}" pair.mjs` });
    const { environment, workspaceRoot } = await environmentFor(context, 'workspace-a');
    const [low, high] = [await findFreePort(), await findFreePort()].sort((a, b) => a - b);
    // The app on its own port, as Vite's 5173, and a helper on a lower one later.
    await writeFile(
      join(workspaceRoot, 'pair.mjs'),
      `import { createServer } from 'node:http';
       createServer((q, s) => s.end('app')).listen(${high}, '127.0.0.1');
       setTimeout(() => createServer((q, s) => s.end('helper')).listen(${low}, '127.0.0.1'), 1_000);`,
    );
    await environment.start(await approved(context));
    await expect
      .poll(() => environment.state, { timeout: 10_000 })
      .toMatchObject({ phase: 'running', page: { port: high } });
    await expect.poll(() => fetch(`http://127.0.0.1:${low}/`).then((r) => r.text())).toBe('helper');
    await delay(2_500);
    expect(environment.state).toMatchObject({ phase: 'running', page: { port: high } });
  });

  it('finds the app, not a helper that answered first, when the app ignores PORT', async () => {
    const context = await setUp({ ...fixtureRecipe, run: `"${process.execPath}" astro.mjs` });
    const { environment, workspaceRoot } = await environmentFor(context, 'workspace-a');
    const [helper, app] = [await findFreePort(), await findFreePort()];
    // As astro dev with @astrojs/netlify: a Blobs server answers an empty 403 at once, the app later.
    await writeFile(
      join(workspaceRoot, 'astro.mjs'),
      `import { createServer } from 'node:http';
       createServer((q, s) => { s.statusCode = 403; s.end(); }).listen(${helper}, '0.0.0.0');
       let first = true;
       setTimeout(() => createServer((q, s) => {
         const wait = first ? 2_000 : 0;
         first = false;
         setTimeout(() => { s.setHeader('content-type', 'text/html'); s.end('<h1>app</h1>'); }, wait);
       }).listen(${app}, '::1'), 1_000);`,
    );
    await environment.start(await approved(context));
    await expect
      .poll(() => environment.state, { timeout: 15_000 })
      .toMatchObject({ phase: 'running', page: { port: app } });
  });

  it('forgets a port the service no longer holds once it exits on its own', async () => {
    const context = await setUp({ ...fixtureRecipe, run: `"${process.execPath}" brief.mjs` });
    const { environment, workspaceRoot } = await environmentFor(context, 'workspace-a');
    const elsewhere = await findFreePort();
    // Ignores PORT, as Vite does, and exits a moment later.
    await writeFile(
      join(workspaceRoot, 'brief.mjs'),
      `import { createServer } from 'node:http';
       createServer((q, s) => s.end('brief')).listen(${elsewhere}, '127.0.0.1');
       setTimeout(() => process.exit(0), 1_000);`,
    );
    await environment.start(await approved(context));
    await expect
      .poll(() => environment.state, { timeout: 10_000 })
      .toMatchObject({ phase: 'running', page: { port: elsewhere } });
    await expect.poll(() => environment.state.phase, { timeout: 10_000 }).toBe('exited');
    const other = await listen(elsewhere);
    cleanups.push(() => new Promise((resolve) => other.close(resolve)));
    expect(await environment.stop()).toEqual({ kind: 'stopped', escalated: false });
  });

  it('clears the page the moment the service exits on its own', async () => {
    const context = await setUp();
    const { environment } = await environmentFor(context, 'workspace-a');
    const recipe = await approved(context);
    await environment.setup(recipe);
    await environment.start(recipe);
    await expect
      .poll(() => environment.state, { timeout: 10_000 })
      .toMatchObject({ phase: 'running', page: { port: environment.ports[0] } });
    const states: string[] = [];
    const watch = setInterval(() => states.push(environment.state.phase), 5);
    const killedAt = Date.now();
    process.kill(-environment.service!.group, 'SIGKILL');
    await expect.poll(() => environment.state.phase).toBe('exited');
    clearInterval(watch);
    expect(environment.state).toEqual({
      phase: 'exited',
      since: aTimestamp,
      exit: { code: null, signal: 'SIGKILL' },
    });
    expect(environment.state.phase === 'exited' && environment.state.since).toBeGreaterThanOrEqual(
      killedAt,
    );
    expect(states).not.toContain('idle');
    expect(environment.output().text).toContain('Ended by SIGKILL');
    expect(await environment.stop()).toEqual({ kind: 'stopped', escalated: false });
    expect(environment.state).toEqual({ phase: 'idle' });
    expect(await environment.start(recipe)).toEqual({ kind: 'started' });
  });

  it('keeps a bounded output log that readers follow by offset', async () => {
    const context = await setUp({ ...fixtureRecipe, setup: 'echo first; echo second' });
    const { environment } = await environmentFor(context, 'workspace-a');
    await environment.setup(await approved(context));
    const all = environment.output();
    expect(all.start).toBe(0);
    expect(all.text).toMatch(/first\nsecond\n/);
    const tail = environment.output(all.end - 'second\n'.length);
    expect(tail).toEqual({ start: all.end - 7, end: all.end, text: 'second\n' });
    expect(environment.output(all.end + 100)).toEqual({ start: all.end, end: all.end, text: '' });
  });

  it('keeps reporting ports a stopped service left bound until they are free, runs nowhere else meanwhile, and forgets its page port', async () => {
    const context = await setUp({
      ...fixtureRecipe,
      run: `"${process.execPath}" escape.mjs; sleep 30`,
    });
    const { environment, workspaceRoot } = await environmentFor(context, 'workspace-a');
    const elsewhere = await findFreePort();
    // The server escapes into its own session, still holding the service's output open.
    await writeFile(
      join(workspaceRoot, 'escape.mjs'),
      `import { spawn } from 'node:child_process';
       import { createServer } from 'node:http';
       import { writeFileSync } from 'node:fs';
       createServer((q, s) => s.end('app')).listen(${elsewhere}, '127.0.0.1');
       const server = spawn(process.execPath, ['server.mjs'], {
         detached: true,
         stdio: ['ignore', 'inherit', 'inherit'],
       });
       writeFileSync('escaped.pid', String(server.pid));
       server.unref();`,
    );
    const recipe = await approved(context);
    expect(await environment.setup(recipe)).toMatchObject({ kind: 'ready' });
    expect(await environment.start(recipe)).toEqual({ kind: 'started' });
    const [port = 0] = environment.ports;
    await fetchService(port);
    await expect
      .poll(() => environment.state, { timeout: 10_000 })
      .toMatchObject({ phase: 'running', page: { port: elsewhere } });
    const escaped = Number(await readFile(join(workspaceRoot, 'escaped.pid'), 'utf8'));
    const killEscaped = () => {
      if (isAlive(escaped)) process.kill(escaped, 'SIGTERM');
    };
    cleanups.push(killEscaped);

    const stillBound = { kind: 'ports-still-bound', ports: [port] };
    expect(await environment.stop()).toEqual(stillBound);
    const held = environment.state;
    await delay(600);
    expect(environment.state).toEqual({
      phase: 'ports-still-bound',
      since: aTimestamp,
      ports: [port],
    });
    expect(environment.state).toEqual(held);
    expect(await environment.stop()).toEqual(stillBound);
    expect(environment.state).toEqual(held);
    // What the service left behind is reported, never run around or stopped.
    expect(await environment.start(recipe)).toEqual(stillBound);
    expect(environment.state).toEqual(held);
    expect(environment.service).toBeUndefined();
    expect(environment.ports[0]).toBe(port);
    expect(isAlive(escaped)).toBe(true);
    expect(await environment.stop()).toEqual(stillBound);

    killEscaped();
    const deadline = Date.now() + 5_000;
    while (!(await isPortFree(port)) && Date.now() < deadline) await delay(25);
    const other = await listen(elsewhere);
    cleanups.push(() => new Promise((resolve) => other.close(resolve)));
    expect(await environment.stop()).toEqual({ kind: 'stopped', escalated: false });
  });

  it('preserves staged, unstaged, untracked and ignored files across setup, start and stop', async () => {
    const context = await setUp();
    const { environment, workspaceRoot } = await environmentFor(context, 'workspace-a');
    const recipe = await approved(context);
    expect(await environment.setup(recipe)).toMatchObject({ kind: 'ready' });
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

    expect(await environment.setup(recipe)).toEqual({
      kind: 'ready',
      files: { copied: [], skipped: ['.env'] },
    });
    for (let cycle = 0; cycle < 2; cycle++) {
      await environment.start(recipe);
      await fetchService(environment.ports[0]!);
      await environment.stop();
    }
    expect(await snapshot()).toEqual(before);
    await expect(context.fixture.worktree('workspace-a')).rejects.toThrow();
    expect(await snapshot()).toEqual(before);
  });
});
