import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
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

describe('addWorktree', () => {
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
});
