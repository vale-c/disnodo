import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { saveShot } from './inspect-shots';

const png = Buffer.from('png');
const folders: string[] = [];
afterEach(async () => {
  await Promise.all(
    folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })),
  );
});

async function folder(): Promise<string> {
  const made = await mkdtemp(join(tmpdir(), 'disnodo-shots-'));
  folders.push(made);
  return made;
}

describe('saveShot', () => {
  it('writes into a folder that ignores itself, inside the checkout', async () => {
    const checkout = await folder();
    const file = await saveShot(checkout, 'button', png);
    expect(file.startsWith(join(await realpath(checkout), '.disnodo', 'inspect'))).toBe(true);
    expect(await readFile(join(checkout, '.disnodo', 'inspect', '.gitignore'), 'utf8')).toBe('*\n');
  });

  it('never writes through a symlink a repository committed', async () => {
    const checkout = await folder();
    const outside = await folder();
    const victim = join(outside, 'authorized_keys');
    await writeFile(victim, 'keep me');
    await mkdir(join(checkout, '.disnodo', 'inspect'), { recursive: true });
    await symlink(victim, join(checkout, '.disnodo', 'inspect', '.gitignore'));
    await saveShot(checkout, 'a', png);
    expect(await readFile(victim, 'utf8')).toBe('keep me');

    const linked = await folder();
    await symlink(outside, join(linked, '.disnodo'));
    await expect(saveShot(linked, 'a', png)).rejects.toThrow(/not a plain folder/);
    expect(await readdir(outside)).toEqual(['authorized_keys']);
  });

  it('removes only the shots it named, keeping the newest', async () => {
    const checkout = await folder();
    const directory = join(checkout, '.disnodo', 'inspect');
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, 'logo.png'), 'tracked');
    for (let i = 0; i < 22; i++) {
      await writeFile(
        join(directory, `2020-01-01T00-00-${String(i).padStart(2, '0')}-000Z-old.png`),
        '',
      );
    }
    await saveShot(checkout, 'new', png);
    const left = await readdir(directory);
    expect(left).toContain('logo.png');
    expect(left.filter((name) => name.endsWith('.png') && name !== 'logo.png')).toHaveLength(20);
  });
});
