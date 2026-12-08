import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { gitEnv } from '../environment/fixture';
import { listFiles, readWorkspaceFile } from './files';
import { git } from './git';

let dir: string;
afterEach(() => rm(dir, { recursive: true, force: true }));

async function checkout(): Promise<string> {
  dir = await mkdtemp(join(tmpdir(), 'disnodo-files-'));
  const root = join(dir, 'work');
  await mkdir(join(root, 'src'), { recursive: true });
  await git(['init', '-q', '-b', 'main'], { cwd: root, env: gitEnv });
  await writeFile(join(root, 'src', 'a.ts'), 'export const a = 1;\n');
  await writeFile(join(root, '.gitignore'), 'secret.env\n');
  await git(['add', '-A'], { cwd: root, env: gitEnv });
  await git(['commit', '-qm', 'start'], { cwd: root, env: gitEnv });
  await writeFile(join(root, 'new.md'), '# new\n');
  await writeFile(join(root, 'secret.env'), 'TOKEN=1\n');
  await writeFile(join(root, 'image.bin'), Buffer.from([1, 0, 2]));
  await writeFile(join(dir, 'outside.txt'), 'not yours\n');
  return root;
}

it('lists tracked and untracked files and leaves ignored ones out', async () => {
  const root = await checkout();
  const { paths, truncated } = await listFiles(root, gitEnv);
  expect(paths).toEqual(['.gitignore', 'image.bin', 'new.md', 'src/a.ts']);
  expect(truncated).toBe(false);
});

it('reads text, names binaries, and reads nothing outside the checkout', async () => {
  const root = await checkout();
  expect(await readWorkspaceFile(root, 'src/a.ts')).toEqual({
    kind: 'text',
    text: 'export const a = 1;\n',
  });
  expect(await readWorkspaceFile(root, 'image.bin')).toEqual({ kind: 'binary' });

  await symlink(join(dir, 'outside.txt'), join(root, 'link.txt'));
  await symlink(dir, join(root, 'up'));
  for (const path of [
    '../outside.txt',
    'src/../../outside.txt',
    join(dir, 'outside.txt'),
    'link.txt',
    'up/outside.txt',
  ]) {
    await expect(readWorkspaceFile(root, path)).rejects.toThrow('not inside the workspace');
  }
});
