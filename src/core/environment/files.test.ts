import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { copyApprovedFiles } from './files';

let root: string;
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function setUp() {
  root = await realpath(await mkdtemp(join(tmpdir(), 'disnodo-files-')));
  const project = join(root, 'project');
  const workspace = join(root, 'workspace');
  const outside = join(root, 'outside');
  await Promise.all([mkdir(project), mkdir(workspace), mkdir(outside)]);
  await writeFile(join(project, '.env'), 'secret\n');
  await mkdir(join(project, 'config'));
  await writeFile(join(project, 'config', 'local.json'), '{}\n');
  await writeFile(join(outside, 'private'), 'not yours\n');
  return { project, workspace, outside };
}

describe('approved file copying', () => {
  it('copies approved files and never overwrites an existing copy', async () => {
    const { project, workspace } = await setUp();
    expect(await copyApprovedFiles(project, workspace, ['.env', 'config/local.json'])).toEqual({
      copied: ['.env', 'config/local.json'],
      skipped: [],
    });
    await writeFile(join(workspace, '.env'), 'edited in the workspace\n');
    expect(await copyApprovedFiles(project, workspace, ['.env'])).toEqual({
      copied: [],
      skipped: ['.env'],
    });
    expect(await readFile(join(workspace, '.env'), 'utf8')).toBe('edited in the workspace\n');
  });

  it('refuses paths that leave the project', async () => {
    const { project, workspace, outside } = await setUp();
    for (const path of [
      '../outside/private',
      '/etc/hostname',
      'config/../../outside/private',
      '',
      '.',
    ]) {
      await expect(copyApprovedFiles(project, workspace, [path])).rejects.toThrow(/Refusing/);
    }
    await symlink(join(outside, 'private'), join(project, 'link'));
    await expect(copyApprovedFiles(project, workspace, ['link'])).rejects.toThrow(/regular file/);
    await symlink(outside, join(project, 'linked-dir'));
    await expect(copyApprovedFiles(project, workspace, ['linked-dir/private'])).rejects.toThrow(
      /outside the project/,
    );
  });

  it('writes nothing when any approved path is refused', async () => {
    const { project, workspace } = await setUp();
    await expect(
      copyApprovedFiles(project, workspace, ['.env', '../outside/private']),
    ).rejects.toThrow(/Refusing/);
    await expect(readFile(join(workspace, '.env'))).rejects.toThrow(/ENOENT/);
  });

  it('refuses to write through a symlink in the workspace', async () => {
    const { project, workspace, outside } = await setUp();
    await symlink(outside, join(workspace, 'config'));
    await expect(copyApprovedFiles(project, workspace, ['config/local.json'])).rejects.toThrow(
      /not a plain directory/,
    );
    await symlink(join(outside, 'private'), join(workspace, '.env'));
    expect(await copyApprovedFiles(project, workspace, ['.env'])).toEqual({
      copied: [],
      skipped: ['.env'],
    });
    expect(await readFile(join(outside, 'private'), 'utf8')).toBe('not yours\n');
  });
});
