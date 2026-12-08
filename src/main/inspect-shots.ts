import { lstat, mkdir, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { join, sep } from 'node:path';

/** Screenshots kept per checkout; older ones go as new ones arrive. */
const shotsKept = 20;

/**
 * Saves a screenshot inside the checkout, where the agent can read it, in a folder that ignores
 * itself so Git never shows it. Only the newest are kept.
 */
export async function saveShot(checkout: string, tag: string, png: Buffer): Promise<string> {
  const root = await realpath(checkout);
  // A repository could commit either folder, or a file in it, as a symlink to anywhere.
  let directory = root;
  for (const part of ['.disnodo', 'inspect']) {
    directory = join(directory, part);
    await mkdir(directory).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    });
    const stat = await lstat(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) {
      throw new Error('The screenshot folder in this checkout is not a plain folder.');
    }
  }
  if (!(await realpath(directory)).startsWith(root + sep)) {
    throw new Error('The screenshot folder leads out of the checkout.');
  }
  // Written once and never over anything already there.
  await writeFile(join(directory, '.gitignore'), '*\n', { flag: 'wx' }).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const name = `${stamp}-${tag.replace(/[^a-z0-9-]/gi, '').slice(0, 20) || 'element'}.png`;
  const file = join(directory, name);
  await writeFile(file, png, { flag: 'wx' });
  // Only shots this code named are ever removed.
  const shots = (await readdir(directory)).filter((each) => shotName.test(each)).sort();
  await Promise.all(
    shots
      .slice(0, Math.max(0, shots.length - shotsKept))
      .map((old) => rm(join(directory, old), { force: true })),
  );
  return file;
}

const shotName = /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-[a-z0-9-]{1,20}\.png$/i;
