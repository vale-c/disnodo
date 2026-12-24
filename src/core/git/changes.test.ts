import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { gitEnv } from '../environment/fixture';
import { changeSummary, discardFile, workspaceChanges } from './changes';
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

it('counts the lines of new files as Git does', async () => {
  root = await mkdtemp(join(tmpdir(), 'disnodo-lines-'));
  const run = (...args: string[]) => git(args, { cwd: root, env: gitEnv });
  await run('init', '-q', '-b', 'main');
  await writeFile(join(root, '.gitattributes'), '*.lock -diff\n*.forced diff\n');
  await run('add', '-A');
  await run('commit', '-qm', 'start');
  const contents = {
    '-dash': 'a\nb\n',
    'a b\n.txt': 'a\n',
    binary: 'a\0b\n',
    crlf: 'a\r\nb\r',
    'deps.lock': 'a\nb\n',
    empty: '',
    'late-nul': `${'a'.repeat(8100)}\0\n`,
    long: 'line\n'.repeat(50_000),
    'nul.forced': 'a\0b\n',
    unended: 'a\nb',
  };
  for (const [name, text] of Object.entries(contents)) await writeFile(join(root, name), text);
  await symlink('unended', join(root, 'link'));
  await symlink('missing', join(root, 'broken-link'));
  await mkdir(join(root, 'nested'));
  await git(['init', '-q'], { cwd: join(root, 'nested'), env: gitEnv });

  const options = { cwd: root, base: 'main', fallback: 'HEAD', env: gitEnv };
  const { files } = await workspaceChanges(options);
  const counted = Object.fromEntries(files.map((file) => [file.path, file.additions]));
  expect(counted).toMatchObject({ long: 50_000, link: 1, binary: null, 'deps.lock': null });
  const summary = await changeSummary(options);

  // Git's own counts, once it tracks the same files.
  await rm(join(root, 'nested'), { recursive: true });
  await run('add', '-A');
  const tracked = await workspaceChanges(options);
  expect(tracked.files.length).toBeGreaterThan(10);
  for (const { path, additions } of tracked.files)
    expect([path, counted[path]]).toEqual([path, additions]);
  expect(summary.additions).toBe(tracked.additions);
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
  expect(await paths()).toEqual(['b.txt']);
  expect(await readFile(join(root, 'b.txt'), 'utf8')).toBe('b, edited\n');
  await expect(discardFile(options, 'a.txt')).rejects.toThrow('no changes');
  await expect(discardFile(options, '../outside')).rejects.toThrow('no changes');
});
