import { existsSync } from 'node:fs';
import { chmod, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createFixture, gitEnv, isAlive } from '../environment/fixture';
import { addWorktree, AlreadyExists, findBranch, git, listBranches } from './git';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** `victim` holds work that exists nowhere else. */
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

async function slowHook(project: string, pidFile: string): Promise<() => Promise<void>> {
  const hook = join(project, '.git', 'hooks', 'post-checkout');
  await writeFile(hook, `#!/bin/sh\necho $$ > "${pidFile}"\nexec sleep 30\n`);
  await chmod(hook, 0o755);
  return () => rm(hook);
}

/** Git's repository variables are unset so the hook can run Git itself. */
async function hook(project: string, name: string, body: string): Promise<() => Promise<void>> {
  const file = join(project, '.git', 'hooks', name);
  await writeFile(file, `#!/bin/sh\nunset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE\n${body}\n`);
  await chmod(file, 0o755);
  return () => rm(file);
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

  it('keeps a checkout that someone added files to before the add failed', async () => {
    const { fixture, run } = await repository();
    // Hides untracked files from `git status` and lets `git worktree remove` delete them.
    await run(['config', 'status.showUntrackedFiles', 'no']);
    await writeFile(join(fixture.project, '.gitignore'), '*.local\n');
    await run(['add', '.gitignore']);
    await run(['commit', '--quiet', '-m', 'ignore local files']);
    const cases = [
      ['untracked', 'echo draft > notes.txt', 'notes.txt'],
      ['ignored', 'echo draft > notes.local', 'notes.local'],
    ] as const;
    for (const [name, change, file] of cases) {
      const path = join(fixture.root, name);
      const removeHook = await hook(fixture.project, 'post-checkout', `${change}\nexit 1`);
      await expect(addWorktree(fixture.project, path, name, { env: gitEnv }), name).rejects.toThrow(
        /removing what it created failed/,
      );
      await removeHook();
      expect(await run(['worktree', 'list', '--porcelain']), name).toContain(path);
      expect(await run(['branch', '--list', name]), name).not.toBe('');
      expect(await readFile(join(path, file), 'utf8'), name).toBe('draft\n');
    }
  });

  it('touches no branch when creating its own fails without being interrupted', async () => {
    const { fixture, run, refs } = await repository();
    // Git cannot make `feature` beside `feature/x`.
    await run(['branch', 'feature/x']);
    const before = await refs();
    const path = join(fixture.root, 'feature');
    await expect(addWorktree(fixture.project, path, 'feature', { env: gitEnv })).rejects.toThrow(
      /feature\/x/,
    );
    expect(existsSync(path)).toBe(false);
    expect(await refs()).toBe(before);
  });

  it('never writes through a symbolic ref that has the branch name', async () => {
    const { fixture, run, refs } = await repository();
    await run(['symbolic-ref', 'refs/heads/alias', 'refs/heads/target']);
    const before = await refs();
    const path = join(fixture.root, 'alias');
    await expect(addWorktree(fixture.project, path, 'alias', { env: gitEnv })).rejects.toThrow(
      /already exists/,
    );
    expect(await refs()).toBe(before);
    expect(existsSync(path)).toBe(false);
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

describe('addWorktree for a branch that exists', { timeout: 30_000 }, () => {
  it('checks the branch out as it is and makes no other', async () => {
    const { fixture, refs } = await repository();
    const before = await refs();
    const path = join(fixture.root, 'on-victim');
    await addWorktree(fixture.project, path, 'victim', { env: gitEnv, existing: true });
    expect((await git(['branch', '--show-current'], { cwd: path, env: gitEnv })).trim()).toBe(
      'victim',
    );
    expect(await readFile(join(path, 'work.txt'), 'utf8')).toBe('unmerged work\n');
    expect(await refs()).toBe(before);
  });

  it('refuses a name that is not a local branch, makes none of it, and finds a branch by its exact name only', async () => {
    const { fixture, run, refs } = await repository();
    // Git would make a branch of a name that only a remote has, and check out a tag detached.
    await run(['remote', 'add', 'origin', join(fixture.root, 'nowhere')]);
    const head = (await run(['rev-parse', 'HEAD'])).trim();
    await run(['update-ref', 'refs/remotes/origin/theirs', head]);
    await run(['tag', 'v1']);
    await run(['branch', 'feature/x']);
    const before = await refs();
    const path = join(fixture.root, 'workspace');
    for (const name of ['theirs', 'origin/theirs', 'v1', 'feature', 'nosuch', 'victim@{0}']) {
      await expect(
        addWorktree(fixture.project, path, name, { env: gitEnv, existing: true }),
        name,
      ).rejects.toThrow(/no branch named|valid branch name/i);
      expect(await refs(), name).toBe(before);
      expect(existsSync(path), name).toBe(false);
    }
    expect(await run(['worktree', 'list', '--porcelain'])).not.toContain(path);
    expect((await findBranch(fixture.project, 'feature/x', { env: gitEnv }))?.name).toBe(
      'feature/x',
    );
    for (const name of ['feature', 'feature/', 'x', 'v1', 'HEAD', 'main@{0}', 'heads/main']) {
      expect(await findBranch(fixture.project, name, { env: gitEnv }), name).toBeUndefined();
    }
  });

  it('refuses a branch that a worktree has checked out, before it creates anything', async () => {
    const { fixture, run, refs } = await repository();
    const elsewhere = join(fixture.root, 'elsewhere');
    await run(['worktree', 'add', '--quiet', elsewhere, 'victim']);
    const before = await refs();
    const path = join(fixture.root, 'workspace');
    await expect(
      addWorktree(fixture.project, path, 'victim', { env: gitEnv, existing: true }),
    ).rejects.toThrow(`victim is checked out in ${elsewhere}`);
    expect(existsSync(path)).toBe(false);
    expect(await refs()).toBe(before);
  });

  it('refuses a second name for a branch, which Git would check out in two folders', async () => {
    const { fixture, run, refs } = await repository();
    // Git checks out what a symbolic ref points at, and does not see that a worktree has it.
    await run(['symbolic-ref', 'refs/heads/alias', 'refs/heads/victim']);
    const before = await refs();
    const path = join(fixture.root, 'workspace');
    await expect(
      addWorktree(fixture.project, path, 'alias', { env: gitEnv, existing: true }),
    ).rejects.toThrow('alias is another name for victim');
    expect(existsSync(path)).toBe(false);
    expect(await refs()).toBe(before);
  });

  it('keeps the branch when its add times out, and removes the rest', async () => {
    const { fixture, run, refs } = await repository();
    const before = await refs();
    const pidFile = join(fixture.root, 'hook.pid');
    const removeHook = await slowHook(fixture.project, pidFile);
    const path = join(fixture.root, 'slow');
    // `victim` at one commit with no worktree looks like a branch this call made.
    await expect(
      addWorktree(fixture.project, path, 'victim', {
        env: gitEnv,
        existing: true,
        timeoutMs: 1_500,
      }),
    ).rejects.toThrow(/timed out after 1500 ms/);
    expect(isAlive(Number(await readFile(pidFile, 'utf8')))).toBe(false);
    expect(await refs()).toBe(before);
    expect(existsSync(path)).toBe(false);
    expect(await run(['worktree', 'list', '--porcelain'])).not.toContain(path);
    await removeHook();
    await addWorktree(fixture.project, path, 'victim', { env: gitEnv, existing: true });
  });
});

describe('local branches', { timeout: 30_000 }, () => {
  it('lists them with the commit and the worktree that holds each, the latest commit first', async () => {
    const { fixture, run } = await repository();
    const elsewhere = join(fixture.root, 'else where');
    await run(['worktree', 'add', '--quiet', '-b', 'busy', elsewhere]);
    const later = await git(['commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'later'], {
      cwd: fixture.project,
      env: { ...gitEnv, GIT_COMMITTER_DATE: '2035-01-01T00:00:00Z' },
    });
    await run(['branch', 'latest', later.trim()]);
    // A second name for a branch is not a branch of its own.
    await run(['symbolic-ref', 'refs/heads/trunk', 'refs/heads/main']);
    const commitOf = async (name: string) => (await run(['rev-parse', name])).trim();
    const listed = await listBranches(fixture.project, { env: gitEnv });
    const latest = {
      name: 'latest',
      commit: later.trim(),
      date: Date.parse('2035-01-01T00:00:00Z'),
      worktree: undefined,
    };
    expect(listed[0]).toEqual(latest);
    const at = expect.any(Number) as number;
    expect([...listed].sort((a, b) => a.name.localeCompare(b.name))).toEqual([
      { name: 'busy', commit: await commitOf('busy'), date: at, worktree: elsewhere },
      latest,
      { name: 'main', commit: await commitOf('main'), date: at, worktree: fixture.project },
      { name: 'victim', commit: await commitOf('victim'), date: at, worktree: undefined },
    ]);
    expect(await listBranches(fixture.project, { env: gitEnv, limit: 1 })).toEqual([latest]);
  });

  it('says whether a branch that is in the way of a new one could be started on', async () => {
    const { fixture, run, refs } = await repository();
    await run(['symbolic-ref', 'refs/heads/trunk', 'refs/heads/main']);
    const before = await refs();
    const path = join(fixture.root, 'workspace');
    for (const [name, taken] of [
      ['victim', 'free-branch'],
      ['main', 'branch'],
      ['trunk', 'branch'],
    ] as const) {
      const error: unknown = await addWorktree(fixture.project, path, name, { env: gitEnv }).then(
        () => undefined,
        (reason: unknown) => reason,
      );
      expect(error, name).toBeInstanceOf(AlreadyExists);
      expect((error as AlreadyExists).taken, name).toBe(taken);
      expect(existsSync(path), name).toBe(false);
    }
    expect(await refs()).toBe(before);
  });
});
