import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { findOnPath } from './path';

let root: string;
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('findOnPath', () => {
  it('finds a command only through an absolute entry', async () => {
    root = await mkdtemp(join(tmpdir(), 'disnodo-path-'));
    const file = join(root, 'code');
    await writeFile(file, '#!/bin/sh\n');
    await chmod(file, 0o755);
    expect(await findOnPath({ PATH: `/nowhere:${root}` }, 'code')).toBe(file);
    // The same folder, named from where this process happens to be.
    const fromHere = relative(process.cwd(), root);
    expect(await findOnPath({ PATH: fromHere }, 'code')).toBeUndefined();
    expect(await findOnPath({ PATH: `.:${fromHere}:` }, 'code')).toBeUndefined();
    expect(await findOnPath({}, 'code')).toBeUndefined();
  });
});
