import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { availableEditors, chosenEditor, openFolder } from './editors';

let root: string;
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function launcher(directory: string, name: string, body = ''): Promise<string> {
  const file = join(directory, name);
  await writeFile(file, `#!/bin/sh\n${body}\n`);
  await chmod(file, 0o755);
  return file;
}

describe('editors', () => {
  it('lists the editors whose launcher is an executable on PATH', async () => {
    root = await mkdtemp(join(tmpdir(), 'disnodo-editors-'));
    const [first, second] = [join(root, 'a'), join(root, 'b')];
    await Promise.all([mkdir(first), mkdir(second)]);
    const cursor = await launcher(second, 'cursor');
    const zeditor = await launcher(second, 'zeditor');
    await launcher(first, 'zed');
    // Not executable, and a directory: neither counts.
    await writeFile(join(first, 'code'), '');
    await mkdir(join(first, 'subl'));

    // Zed's own name for its launcher wins over the name another program may hold.
    expect(await availableEditors({ PATH: `${first}:${second}` })).toEqual([
      { id: 'cursor', name: 'Cursor', file: cursor },
      { id: 'zed', name: 'Zed', file: zeditor },
    ]);
    expect(await availableEditors({})).toEqual([]);
  });

  it('takes a stored choice only while it names an editor that is found', () => {
    const found = [
      { id: 'cursor', name: 'Cursor' },
      { id: 'zed', name: 'Zed' },
    ] as const;
    expect(chosenEditor('zed', found)).toBe('zed');
    expect(chosenEditor('vscode', found)).toBeNull();
    expect(chosenEditor('rm -rf', found)).toBeNull();
    expect(chosenEditor(undefined, found)).toBeNull();
  });

  it('starts the launcher on the folder as one argument, apart from the app and without its variables', async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'disnodo-editors-')));
    const folder = join(root, 'a folder; echo $(injected) "quoted"');
    await mkdir(folder);
    const record = join(root, 'record');
    const file = await launcher(
      root,
      'code',
      // The last line says whether it leads a process group of its own.
      `group=$(ps -o pgid= -p $$ | tr -d ' '); [ "$group" = "$$" ] && own=leads || own=follows
{ printf '%s\\n' "$#" "$1" "$PWD" "\${ELECTRON_RUN_AS_NODE-unset}" "$KEPT" "$own"; } > '${record}.part' && mv '${record}.part' '${record}'`,
    );
    await openFolder({ id: 'vscode', name: 'VS Code', file }, folder, {
      PATH: process.env['PATH'],
      ELECTRON_RUN_AS_NODE: '1',
      KEPT: 'kept',
    });
    await expect
      .poll(() => readFile(record, 'utf8').catch(() => ''))
      .toBe(`1\n${folder}\n${folder}\nunset\nkept\nleads\n`);
  });

  it('fails when the launcher cannot start', async () => {
    root = await mkdtemp(join(tmpdir(), 'disnodo-editors-'));
    await expect(
      openFolder({ id: 'vscode', name: 'VS Code', file: join(root, 'missing') }, root, {}),
    ).rejects.toThrow(/ENOENT/);
  });
});
