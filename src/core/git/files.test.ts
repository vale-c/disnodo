import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { gitEnv } from '../environment/fixture';
import { listFiles, readWorkspaceFile, writeWorkspaceFile } from './files';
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
  expect(await readWorkspaceFile(root, 'src/a.ts')).toMatchObject({
    kind: 'text',
    text: 'export const a = 1;\n',
    readOnly: null,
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

/** Reads a file to edit it, as the window does. */
async function opened(root: string, path: string) {
  const content = await readWorkspaceFile(root, path);
  if (content.kind !== 'text') throw new Error(`${path} is not text`);
  return content;
}

it('saves over the version it read, and never over a write it has not seen', async () => {
  const root = await checkout();
  const file = join(root, 'src', 'a.ts');
  const mine = await opened(root, 'src/a.ts');
  const saved = await writeWorkspaceFile(root, 'src/a.ts', 'export const a = 2;\n', mine.version);
  expect(saved.kind).toBe('saved');
  expect(await readFile(file, 'utf8')).toBe('export const a = 2;\n');

  // An agent writes after the editor read the file: the old version no longer saves.
  await writeFile(file, 'export const a = 3; // agent\n');
  expect(await writeWorkspaceFile(root, 'src/a.ts', 'mine\n', mine.version)).toEqual({
    kind: 'conflict',
  });
  expect(await readFile(file, 'utf8')).toBe('export const a = 3; // agent\n');

  // A removed file is a change on disk too, and saving does not bring it back.
  const latest = await opened(root, 'src/a.ts');
  await rm(file);
  expect(await writeWorkspaceFile(root, 'src/a.ts', 'mine\n', latest.version)).toEqual({
    kind: 'conflict',
  });
  await expect(stat(file)).rejects.toThrow(/ENOENT/);
  // No temporary file is left behind.
  expect(await readdir(join(root, 'src'))).toEqual([]);
});

it('keeps the file mode, its bytes and its line endings', async () => {
  const root = await checkout();
  const script = join(root, 'run.sh');
  await writeFile(script, '\uFEFF#!/bin/sh\r\necho café\r\n');
  await chmod(script, 0o751);
  const content = await opened(root, 'run.sh');
  expect(content.readOnly).toBeNull();
  const next = content.text.replace('café', 'thé');
  expect((await writeWorkspaceFile(root, 'run.sh', next, content.version)).kind).toBe('saved');
  expect((await stat(script)).mode & 0o7777).toBe(0o751);
  expect(await readFile(script)).toEqual(Buffer.from('\uFEFF#!/bin/sh\r\necho thé\r\n', 'utf8'));
});

it('opens read-only what a save would rewrite or what the disk refuses', async () => {
  const root = await checkout();
  await writeFile(join(root, 'latin1.txt'), Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]));
  await writeFile(join(root, 'mixed.txt'), 'one\r\ntwo\n');
  await writeFile(join(root, 'locked.txt'), 'locked\n');
  await chmod(join(root, 'locked.txt'), 0o444);
  expect((await opened(root, 'latin1.txt')).readOnly).toMatch(/UTF-8/);
  expect((await opened(root, 'mixed.txt')).readOnly).toMatch(/line endings/);
  const locked = await opened(root, 'locked.txt');
  expect(locked.readOnly).toMatch(/Read-only/);
  // The window cannot get around it: main refuses the save and the file keeps its bytes.
  await expect(writeWorkspaceFile(root, 'locked.txt', 'x', locked.version)).rejects.toThrow(
    /read-only/,
  );
  expect(await readFile(join(root, 'locked.txt'), 'utf8')).toBe('locked\n');
});

it('saves nothing outside the checkout', async () => {
  const root = await checkout();
  const outside = await readWorkspaceFile(join(dir), 'outside.txt');
  if (outside.kind !== 'text') throw new Error('fixture');
  await symlink(join(dir, 'outside.txt'), join(root, 'link.txt'));
  for (const path of ['../outside.txt', join(dir, 'outside.txt'), 'link.txt']) {
    await expect(writeWorkspaceFile(root, path, 'gotcha\n', outside.version)).rejects.toThrow(
      'not inside the workspace',
    );
  }
  expect(await readFile(join(dir, 'outside.txt'), 'utf8')).toBe('not yours\n');
});
