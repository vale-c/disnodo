import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { gitEnv } from '../environment/fixture';
import { discardFile, workspaceChanges } from './changes';
import { git } from './git';

let root: string;
afterEach(() => rm(root, { recursive: true, force: true }));

it('shows commits, uncommitted edits, renames and new files since the branch left main', async () => {
  root = await mkdtemp(join(tmpdir(), 'disnodo-changes-'));
  const run = (...args: string[]) => git(args, { cwd: root, env: gitEnv });
  await run('init', '-q', '-b', 'main');
  await writeFile(join(root, 'a.txt'), 'one\ntwo\n');
  await writeFile(join(root, 'old.txt'), 'moved\nas it was\nunchanged\n');
  await writeFile(join(root, '.gitignore'), 'ignored\n');
  await run('add', '-A');
  await run('commit', '-qm', 'start');
  await run('switch', '-qc', 'work');
  await writeFile(join(root, 'a.txt'), 'one\ntwo\nthree\n');
  await run('commit', '-qam', 'add three');
  // Main moves on: its new commit is not the workspace's work.
  await run('switch', '-q', 'main');
  await writeFile(join(root, 'main-only.txt'), 'x\n');
  await run('add', '-A');
  await run('commit', '-qm', 'main moves');
  await run('switch', '-q', 'work');
  await writeFile(join(root, 'a.txt'), 'one\nthree\n');
  await run('mv', 'old.txt', 'new.txt');
  await writeFile(join(root, 'fresh.txt'), 'hello\nworld\n');
  await writeFile(join(root, 'ignored'), 'secret\n');

  // Settings that change a patch's headers, as a user's own config may have.
  const config = join(root, '.git', 'user-config');
  await writeFile(config, '[diff]\n\tmnemonicPrefix = true\n\tnoprefix = true\n');
  const env = { ...gitEnv, GIT_CONFIG_GLOBAL: config };
  const changes = await workspaceChanges({ cwd: root, base: 'main', fallback: 'HEAD', env });
  expect(changes.files).toEqual([
    { path: 'a.txt', oldPath: null, status: 'modified', additions: 1, deletions: 1 },
    { path: 'fresh.txt', oldPath: null, status: 'added', additions: 2, deletions: 0 },
    { path: 'new.txt', oldPath: 'old.txt', status: 'renamed', additions: 0, deletions: 0 },
  ]);
  expect(changes).toMatchObject({ fileCount: 3, additions: 3, deletions: 1, truncated: false });
  expect(changes.patch).toContain('diff --git a/a.txt b/a.txt');
  expect(changes.patch).toContain('+++ b/fresh.txt');
  expect(changes.patch).toContain('rename to new.txt');
  expect(changes.patch).not.toContain('main-only');
  expect(changes.patch).not.toContain('secret');
});

it('discards one file back to the merge-base and leaves every other change alone', async () => {
  root = await mkdtemp(join(tmpdir(), 'disnodo-discard-'));
  const run = (...args: string[]) => git(args, { cwd: root, env: gitEnv });
  await run('init', '-q', '-b', 'main');
  await writeFile(join(root, 'a.txt'), 'a\n');
  await writeFile(join(root, 'b.txt'), 'b\n');
  await writeFile(join(root, 'old.txt'), 'kept\nas\nit was\n');
  await run('add', '-A');
  await run('commit', '-qm', 'start');
  await run('switch', '-qc', 'work');
  await writeFile(join(root, 'a.txt'), 'a, committed\n');
  await run('commit', '-qam', 'edit a');
  await writeFile(join(root, 'a.txt'), 'a, committed and edited\n');
  await writeFile(join(root, 'b.txt'), 'b, edited\n');
  await run('mv', 'old.txt', 'new.txt');
  await writeFile(join(root, 'fresh.txt'), 'new\n');
  await writeFile(join(root, 'staged.txt'), 'staged\n');
  await run('add', 'staged.txt');
  const options = { cwd: root, base: 'main', fallback: 'HEAD', env: gitEnv };
  const paths = async () => (await workspaceChanges(options)).files.map((file) => file.path);

  await discardFile(options, 'a.txt');
  expect(await readFile(join(root, 'a.txt'), 'utf8')).toBe('a\n');
  await discardFile(options, 'fresh.txt');
  await discardFile(options, 'staged.txt');
  await discardFile(options, 'new.txt');
  expect(await readFile(join(root, 'old.txt'), 'utf8')).toBe('kept\nas\nit was\n');
  // The one change not discarded is still there, and nothing else is.
  expect(await paths()).toEqual(['b.txt']);
  expect(await readFile(join(root, 'b.txt'), 'utf8')).toBe('b, edited\n');
  await expect(discardFile(options, 'a.txt')).rejects.toThrow('no changes');
  await expect(discardFile(options, '../outside')).rejects.toThrow('no changes');
});
