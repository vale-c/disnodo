import { existsSync } from 'node:fs';
import { chmod, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, describe, expect, it } from 'vitest';
import { createFixture, gitEnv } from '../environment/fixture';
import { addWorktree, git } from './git';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** A repository with `main` and an unmerged `victim` branch whose work exists nowhere else. */
async function repository() {
  const fixture = await createFixture();
  cleanups.push(() => fixture.remove());
  const run = (args: string[]) => git(args, { cwd: fixture.project, env: gitEnv });
  await run(['switch', '--quiet', '-c', 'victim']);
  await writeFile(join(fixture.project, 'work.txt'), 'unmerged work\n');
  await run(['add', 'work.txt']);
  await run(['commit', '--quiet', '-m', 'unmerged work']);
  await run(['switch', '--quiet', 'main']);
  const refs = async () => run(['for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads']);
  return { fixture, run, refs };
}

/** Installs a post-checkout hook that records its PID, then outlasts any deadline. */
async function slowHook(project: string, pidFile: string): Promise<() => Promise<void>> {
  const hook = join(project, '.git', 'hooks', 'post-checkout');
  await writeFile(hook, `#!/bin/sh\necho $$ > "${pidFile}"\nexec sleep 30\n`);
  await chmod(hook, 0o755);
  return () => rm(hook);
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe('addWorktree', { timeout: 30_000 }, () => {
  it('refuses branch names that Git would read as options or expand', async () => {
    const { fixture, refs } = await repository();
    const before = await refs();
    for (const branch of ['-D', '-f', '-M', '--detach', '@{-1}', 'HEAD', 'a..b']) {
      const added = addWorktree(fixture.project, join(fixture.root, 'workspace'), branch, {
        env: gitEnv,
        base: 'victim',
      });
      const error: unknown = await added.then(
        () => undefined,
        (reason: unknown) => reason,
      );
      expect(await refs(), branch).toBe(before);
      expect(String(error)).toMatch(/valid branch name/i);
    }
  });

  it('reports a timeout, ends the hook and removes what the attempt created', async () => {
    const { fixture, run, refs } = await repository();
    const before = await refs();
    const pidFile = join(fixture.root, 'hook.pid');
    const removeHook = await slowHook(fixture.project, pidFile);
    const path = join(fixture.root, 'slow');
    await expect(
      addWorktree(fixture.project, path, 'slow', { env: gitEnv, timeoutMs: 1_500 }),
    ).rejects.toThrow(/timed out after 1500 ms/);
    expect(isAlive(Number(await readFile(pidFile, 'utf8')))).toBe(false);
    expect(existsSync(path)).toBe(false);
    expect(await refs()).toBe(before);
    expect(await run(['worktree', 'list', '--porcelain'])).not.toContain(path);
    await removeHook();
    await addWorktree(fixture.project, path, 'slow', { env: gitEnv });
  });

  it('removes what an add timed out during checkout created', async () => {
    const { fixture, run, refs } = await repository();
    await writeFile(join(fixture.project, '.gitattributes'), 'slow.txt filter=slow\n');
    await writeFile(join(fixture.project, 'slow.txt'), 'checked out through a filter\n');
    await run(['add', '.gitattributes', 'slow.txt']);
    await run(['commit', '--quiet', '-m', 'filtered file']);
    const before = await refs();
    const pidFile = join(fixture.root, 'filter.pid');
    // The smudge filter never finishes, so the deadline lands mid-checkout.
    await run(['config', 'filter.slow.smudge', `echo $$ > "${pidFile}"; exec sleep 30`]);
    const path = join(fixture.root, 'slow');
    await expect(
      addWorktree(fixture.project, path, 'slow', { env: gitEnv, timeoutMs: 1_500 }),
    ).rejects.toThrow(/timed out after 1500 ms/);
    expect(isAlive(Number(await readFile(pidFile, 'utf8')))).toBe(false);
    expect(existsSync(path)).toBe(false);
    expect(await refs()).toBe(before);
    expect(await run(['worktree', 'list', '--porcelain'])).not.toContain(path);
    await run(['config', '--unset', 'filter.slow.smudge']);
    await addWorktree(fixture.project, path, 'slow', { env: gitEnv });
  });

  it('reports a cancel, ends the hook and removes what the attempt created', async () => {
    const { fixture, run, refs } = await repository();
    const before = await refs();
    const pidFile = join(fixture.root, 'hook.pid');
    await slowHook(fixture.project, pidFile);
    const path = join(fixture.root, 'slow');
    const cancel = new AbortController();
    const added = addWorktree(fixture.project, path, 'slow', {
      env: gitEnv,
      signal: cancel.signal,
    });
    const deadline = Date.now() + 10_000;
    while (!existsSync(pidFile) && Date.now() < deadline) await delay(20);
    cancel.abort();
    await expect(added).rejects.toThrow(/was cancelled/);
    expect(isAlive(Number(await readFile(pidFile, 'utf8')))).toBe(false);
    expect(existsSync(path)).toBe(false);
    expect(await refs()).toBe(before);
    expect(await run(['worktree', 'list', '--porcelain'])).not.toContain(path);
  });

  it('never touches an existing directory or branch, and leaves no branch behind', async () => {
    const { fixture, refs } = await repository();
    const before = await refs();
    const occupied = join(fixture.root, 'occupied');
    await mkdir(occupied);
    await writeFile(join(occupied, 'keep.txt'), 'mine\n');
    const empty = join(fixture.root, 'empty');
    await mkdir(empty);
    for (const path of [occupied, empty]) {
      await expect(addWorktree(fixture.project, path, 'fresh', { env: gitEnv })).rejects.toThrow(
        /already exists/,
      );
      expect(await refs()).toBe(before);
    }
    expect(await readdir(occupied)).toEqual(['keep.txt']);
    expect(await readdir(empty)).toEqual([]);

    const unused = join(fixture.root, 'unused');
    await expect(addWorktree(fixture.project, unused, 'victim', { env: gitEnv })).rejects.toThrow(
      /already exists/,
    );
    expect(await refs()).toBe(before);
    expect(existsSync(unused)).toBe(false);
  });

  it('lets one of two overlapping adds win and never undoes the winner', async () => {
    const { fixture } = await repository();
    const add = (path: string, branch: string) =>
      addWorktree(fixture.project, join(fixture.root, path), branch, { env: gitEnv });
    const currentBranch = (path: string) =>
      git(['branch', '--show-current'], { cwd: join(fixture.root, path), env: gitEnv });
    const branchExists = async (branch: string) =>
      (await git(['branch', '--list', branch], { cwd: fixture.project, env: gitEnv })).trim() !==
      '';
    for (const round of [1, 2, 3]) {
      const cases: [string, [string, string], [string, string]][] = [
        ['same path and branch', [`p${round}`, `b${round}`], [`p${round}`, `b${round}`]],
        ['same branch', [`q${round}a`, `c${round}`], [`q${round}b`, `c${round}`]],
        ['same path', [`r${round}`, `d${round}a`], [`r${round}`, `d${round}b`]],
      ];
      for (const [name, first, second] of cases) {
        const results = await Promise.allSettled([add(...first), add(...second)]);
        const winners = [first, second].filter(
          (_, index) => results[index]!.status === 'fulfilled',
        );
        expect(winners, name).toHaveLength(1);
        const [winnerPath, winnerBranch] = winners[0]!;
        const [loserPath, loserBranch] = winners[0] === first ? second : first;
        expect(existsSync(join(fixture.root, winnerPath)), `${name}: winner's directory`).toBe(
          true,
        );
        expect((await currentBranch(winnerPath)).trim(), name).toBe(winnerBranch);
        if (loserPath !== winnerPath)
          expect(existsSync(join(fixture.root, loserPath)), name).toBe(false);
        if (loserBranch !== winnerBranch) expect(await branchExists(loserBranch), name).toBe(false);
      }
    }
  });
});
