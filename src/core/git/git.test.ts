import { existsSync } from 'node:fs';
import { chmod, mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, describe, expect, it } from 'vitest';
import { createFixture, gitEnv } from '../environment/fixture';
import { addWorktree, AlreadyExists, findBranch, git, listBranches } from './git';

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

/** Installs a hook that runs `body` with Git's repository variables unset, so it can run Git itself. */
async function hook(project: string, name: string, body: string): Promise<() => Promise<void>> {
  const file = join(project, '.git', 'hooks', name);
  await writeFile(file, `#!/bin/sh\nunset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE\n${body}\n`);
  await chmod(file, 0o755);
  return () => rm(file);
}

/** A reference-transaction hook body that runs `action` once `branch` has just been created. */
function onBranchCreated(branch: string, action: string): string {
  return [
    '[ "$1" = committed ] || exit 0',
    `grep -q "^0\\{40\\} [0-9a-f]\\{40\\} refs/heads/${branch}$" || exit 0`,
    action,
  ].join('\n');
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

  it('leaves a worktree another caller added at the path after Git abandoned this one', async () => {
    const { fixture, run } = await repository();
    const path = join(fixture.root, 'shared');
    // While this add's post-checkout hook runs, another caller replaces its
    // checkout with one for another branch and starts working there. Then
    // the hook fails, so this add fails.
    await hook(
      fixture.project,
      'post-checkout',
      [
        '[ -n "$INNER_ADD" ] && exit 0',
        'export INNER_ADD=1',
        `cd "${fixture.project}"`,
        `git worktree remove --force "${path}"`,
        `git worktree add --quiet -b other "${path}"`,
        `echo draft > "${path}/notes.txt"`,
        'exit 1',
      ].join('\n'),
    );
    await expect(addWorktree(fixture.project, path, 'mine', { env: gitEnv })).rejects.toThrow(
      /post-checkout|failed/,
    );
    expect(await readFile(join(path, 'notes.txt'), 'utf8')).toBe('draft\n');
    expect((await git(['branch', '--show-current'], { cwd: path, env: gitEnv })).trim()).toBe(
      'other',
    );
    expect(await run(['branch', '--list', 'mine'])).toBe('');
  });

  it('leaves a checkout that someone locked or added files to before the add failed', async () => {
    const { fixture, run } = await repository();
    // Hides untracked files from `git status` and lets `git worktree remove` delete them.
    await run(['config', 'status.showUntrackedFiles', 'no']);
    await writeFile(join(fixture.project, '.gitignore'), '*.local\n');
    await run(['add', '.gitignore']);
    await run(['commit', '--quiet', '-m', 'ignore local files']);
    const cases = [
      ['locked', `git -C "${fixture.project}" worktree lock --reason mine "$PWD"`, undefined],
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
      if (file) expect(await readFile(join(path, file), 'utf8'), name).toBe('draft\n');
    }
  });

  it('leaves the branch when another worktree checked it out first', async () => {
    const { fixture, run } = await repository();
    const path = join(fixture.root, 'mine');
    const elsewhere = join(fixture.root, 'elsewhere');
    await hook(
      fixture.project,
      'reference-transaction',
      onBranchCreated(
        'taken',
        `git -C "${fixture.project}" worktree add --quiet "${elsewhere}" taken`,
      ),
    );
    await expect(addWorktree(fixture.project, path, 'taken', { env: gitEnv })).rejects.toThrow(
      /already (used|checked out)/,
    );
    expect(existsSync(path)).toBe(false);
    expect((await git(['branch', '--show-current'], { cwd: elsewhere, env: gitEnv })).trim()).toBe(
      'taken',
    );
    expect(await run(['branch', '--list', 'taken'])).not.toBe('');
  });

  it('touches no branch when creating its own fails without being interrupted', async () => {
    const { fixture, run, refs } = await repository();
    await run(['branch', 'feature/x']);
    // A lock that nobody releases makes Git fail to write the branch, which is not there yet.
    const lock = join(fixture.project, '.git', 'refs', 'heads', 'held.lock');
    await writeFile(lock, '');
    const before = await refs();
    for (const [branch, failure] of [
      ['feature', /feature\/x/],
      ['held', /held\.lock/],
    ] as const) {
      const path = join(fixture.root, branch);
      const error: unknown = await addWorktree(fixture.project, path, branch, { env: gitEnv }).then(
        () => undefined,
        (reason: unknown) => reason,
      );
      expect(String(error), branch).toMatch(failure);
      expect(String(error), branch).not.toMatch(/removing what it created/);
      expect(existsSync(path), branch).toBe(false);
      expect(await refs(), branch).toBe(before);
    }
    await rm(lock);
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

  it('checks out where it claimed even if a symlink on the way changes', async () => {
    const { fixture } = await repository();
    const [claimed, other, link] = ['claimed', 'other', 'link'].map((name) =>
      join(fixture.root, name),
    ) as [string, string, string];
    await mkdir(claimed);
    await mkdir(join(other, 'moved'), { recursive: true });
    await symlink(claimed, link);
    await hook(
      fixture.project,
      'reference-transaction',
      onBranchCreated('moved', `ln -sfn "${other}" "${link}"`),
    );
    await addWorktree(fixture.project, join(link, 'moved'), 'moved', { env: gitEnv });
    expect(
      (
        await git(['branch', '--show-current'], { cwd: join(claimed, 'moved'), env: gitEnv })
      ).trim(),
    ).toBe('moved');
    expect(await readdir(join(other, 'moved'))).toEqual([]);
  });

  it('removes a branch that a cancelled creation made, so the add can be retried', async () => {
    const { fixture, refs } = await repository();
    const before = await refs();
    const pidFile = join(fixture.root, 'hook.pid');
    const removeHook = await hook(
      fixture.project,
      'reference-transaction',
      onBranchCreated('stuck', `echo $$ > "${pidFile}"\nexec sleep 30`),
    );
    const path = join(fixture.root, 'stuck');
    const cancel = new AbortController();
    const added = addWorktree(fixture.project, path, 'stuck', {
      env: gitEnv,
      signal: cancel.signal,
    });
    const deadline = Date.now() + 10_000;
    while (!existsSync(pidFile) && Date.now() < deadline) await delay(20);
    cancel.abort();
    await expect(added).rejects.toThrow(/was cancelled/);
    expect(isAlive(Number(await readFile(pidFile, 'utf8')))).toBe(false);
    expect(await refs()).toBe(before);
    expect(existsSync(path)).toBe(false);
    await removeHook();
    await addWorktree(fixture.project, path, 'stuck', { env: gitEnv });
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

  it('refuses a name that is not a local branch, and makes none of it', async () => {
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
  });

  it('refuses a branch that a worktree has checked out, before it creates anything', async () => {
    const { fixture, run, refs } = await repository();
    const elsewhere = join(fixture.root, 'elsewhere');
    await run(['worktree', 'add', '--quiet', elsewhere, 'victim']);
    const before = await refs();
    const path = join(fixture.root, 'workspace');
    // `main` is in the project's own folder, and `victim` in a second worktree.
    for (const [branch, holder] of [
      ['main', fixture.project],
      ['victim', elsewhere],
    ] as const) {
      const error: unknown = await addWorktree(fixture.project, path, branch, {
        env: gitEnv,
        existing: true,
      }).then(
        () => undefined,
        (reason: unknown) => reason,
      );
      expect(String(error), branch).toContain(`${branch} is checked out in`);
      expect(String(error), branch).toContain(holder.split('/').at(-1));
      expect(existsSync(path), branch).toBe(false);
      expect(await refs(), branch).toBe(before);
    }
  });

  it('refuses a second name for a branch, which Git would check out in two folders', async () => {
    const { fixture, run, refs } = await repository();
    // Git checks out what a symbolic ref points at, and does not see that a worktree has it.
    await run(['symbolic-ref', 'refs/heads/trunk', 'refs/heads/main']);
    await run(['symbolic-ref', 'refs/heads/alias', 'refs/heads/victim']);
    const before = await refs();
    const worktrees = await run(['worktree', 'list', '--porcelain']);
    const path = join(fixture.root, 'workspace');
    for (const [name, own] of [
      ['trunk', 'main'],
      ['alias', 'victim'],
    ] as const) {
      await expect(
        addWorktree(fixture.project, path, name, { env: gitEnv, existing: true }),
        name,
      ).rejects.toThrow(`${name} is another name for ${own}`);
      expect(existsSync(path), name).toBe(false);
    }
    expect(await refs()).toBe(before);
    expect(await run(['worktree', 'list', '--porcelain'])).toBe(worktrees);
  });

  it('keeps the branch when its add times out, and removes the rest', async () => {
    const { fixture, run, refs } = await repository();
    const before = await refs();
    const pidFile = join(fixture.root, 'hook.pid');
    const removeHook = await slowHook(fixture.project, pidFile);
    const path = join(fixture.root, 'slow');
    // `victim` sits at one commit with no worktree, which is how a branch this call made looks.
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

  it('keeps the branch when its folder is taken', async () => {
    const { fixture, refs } = await repository();
    const before = await refs();
    const occupied = join(fixture.root, 'occupied');
    await mkdir(occupied);
    await writeFile(join(occupied, 'keep.txt'), 'mine\n');
    await expect(
      addWorktree(fixture.project, occupied, 'victim', { env: gitEnv, existing: true }),
    ).rejects.toThrow(/already exists/);
    expect(await refs()).toBe(before);
    expect(await readdir(occupied)).toEqual(['keep.txt']);
  });
});

describe('local branches', { timeout: 30_000 }, () => {
  it('lists them with the commit and the worktree that holds each, the latest commit first', async () => {
    const { fixture, run } = await repository();
    const elsewhere = join(fixture.root, 'else where');
    await run(['worktree', 'add', '--quiet', '-b', 'busy', elsewhere]);
    // A commit dated after every other, made without a checkout.
    const later = await git(['commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'later'], {
      cwd: fixture.project,
      env: { ...gitEnv, GIT_COMMITTER_DATE: '2035-01-01T00:00:00Z' },
    });
    await run(['branch', 'latest', later.trim()]);
    const commitOf = async (name: string) => (await run(['rev-parse', name])).trim();
    const listed = await listBranches(fixture.project, { env: gitEnv });
    const latest = { name: 'latest', commit: later.trim(), worktree: undefined };
    expect(listed[0]).toEqual(latest);
    expect([...listed].sort((a, b) => a.name.localeCompare(b.name))).toEqual([
      { name: 'busy', commit: await commitOf('busy'), worktree: elsewhere },
      latest,
      { name: 'main', commit: await commitOf('main'), worktree: fixture.project },
      { name: 'victim', commit: await commitOf('victim'), worktree: undefined },
    ]);
    expect(await listBranches(fixture.project, { env: gitEnv, limit: 1 })).toEqual([latest]);
  });

  it('leaves a second name for a branch out of the list, and finds it as one', async () => {
    const { fixture, run } = await repository();
    await run(['symbolic-ref', 'refs/heads/trunk', 'refs/heads/main']);
    const listed = await listBranches(fixture.project, { env: gitEnv });
    expect(listed.map(({ name }) => name).sort()).toEqual(['main', 'victim']);
    expect(await findBranch(fixture.project, 'trunk', { env: gitEnv })).toMatchObject({
      name: 'trunk',
      aliasOf: 'refs/heads/main',
    });
    expect((await findBranch(fixture.project, 'main', { env: gitEnv }))?.aliasOf).toBeUndefined();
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

  it('finds a branch by its exact name only', async () => {
    const { fixture, run } = await repository();
    await run(['branch', 'feature/x']);
    await run(['tag', 'v1']);
    expect((await findBranch(fixture.project, 'feature/x', { env: gitEnv }))?.name).toBe(
      'feature/x',
    );
    for (const name of ['feature', 'feature/', 'x', 'v1', 'HEAD', 'main@{0}', 'heads/main']) {
      expect(await findBranch(fixture.project, name, { env: gitEnv }), name).toBeUndefined();
    }
  });
});
