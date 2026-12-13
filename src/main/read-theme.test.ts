import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readTheme } from './read-theme';

describe('local theme includes', () => {
  let home: string;
  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'disnodo-theme-'));
  });

  afterEach(async () => {
    await rm(home, { recursive: true, force: true });
  });

  it('refuses a cycle and a symlink outside the selected folder', async () => {
    const child = join(home, 'child.json');
    const base = join(home, 'base.json');
    await writeFile(child, '{"include":"./base.json"}');
    await writeFile(base, '{"include":"./child.json"}');
    await expect(readTheme(child)).rejects.toThrow('circular include');
    await writeFile(child, '{"include":"./outside.json"}');
    await symlink(tmpdir(), join(home, 'outside.json'));
    await expect(readTheme(child)).rejects.toThrow('selected theme’s folder');
  });
});
