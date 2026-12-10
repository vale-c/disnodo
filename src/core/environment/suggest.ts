import { constants } from 'node:fs';
import { lstat, open, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { git } from '../git/git';
import type { MissingTool } from '@shared/missing-tool';
import type { RecipeDraft } from '@shared/workspace';
import { findOnPath } from '../process/path';
import { missingTool } from './missing';

const manifestLimit = 1024 * 1024;

const packageJson = z.object({
  packageManager: z.string().optional(),
  scripts: z.record(z.string(), z.string()).optional(),
});

type PackageManager = 'pnpm' | 'yarn' | 'bun' | 'npm';

/** In the order a project with several most likely uses them. */
const lockfiles: readonly (readonly [string, PackageManager])[] = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'],
  ['package-lock.json', 'npm'],
];

/** A starting recipe from the project's manifests; nothing runs until the user approves a recipe. */
export async function suggestRecipe(
  projectRoot: string,
  env: NodeJS.ProcessEnv,
): Promise<RecipeDraft> {
  const files = await ignoredEnvFiles(projectRoot, env);
  const manifest = await readManifest(join(projectRoot, 'package.json'));
  if (!manifest) return { setup: '', run: '', files };
  const { manager } = await packageManagerOf(projectRoot, manifest.packageManager);
  const scripts = manifest.scripts ?? {};
  const script = ['dev', 'start'].find((name) => scripts[name] !== undefined);
  return {
    setup: `${manager} install`,
    run: script ? `${manager} run ${script}` : '',
    files,
  };
}

/** The project's package manager when `env`'s PATH lacks it; null when found or there is no package.json. */
export async function missingPackageManager(
  projectRoot: string,
  env: NodeJS.ProcessEnv,
): Promise<MissingTool | null> {
  const manifest = await readManifest(join(projectRoot, 'package.json'));
  if (!manifest) return null;
  const { manager, source } = await packageManagerOf(projectRoot, manifest.packageManager);
  if (await findOnPath(env, manager)) return null;
  return missingTool(manager, source, env);
}

async function packageManagerOf(
  root: string,
  declared: string | undefined,
): Promise<{ manager: PackageManager; source: MissingTool['source'] }> {
  const name = declared?.split('@')[0];
  if (name === 'pnpm' || name === 'yarn' || name === 'bun' || name === 'npm') {
    return { manager: name, source: { kind: 'packageManager' } };
  }
  for (const [file, manager] of lockfiles) {
    if (await isRegularFile(join(root, file)))
      return { manager, source: { kind: 'lockfile', file } };
  }
  return { manager: 'npm', source: { kind: 'default' } };
}

async function readManifest(file: string): Promise<z.infer<typeof packageJson> | undefined> {
  let handle;
  try {
    handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return undefined;
  }
  try {
    const stats = await handle.stat();
    if (!stats.isFile() || stats.size > manifestLimit) return undefined;
    const parsed = packageJson.safeParse(JSON.parse(await handle.readFile('utf8')));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  } finally {
    await handle.close();
  }
}

/** `.env` files at the root that Git ignores, so a worktree lacks them. */
async function ignoredEnvFiles(root: string, env: NodeJS.ProcessEnv): Promise<string[]> {
  const names: string[] = [];
  for (const name of (await readdir(root)).sort()) {
    if (/^\.env(\..+)?$/.test(name) && (await isRegularFile(join(root, name)))) names.push(name);
  }
  if (names.length === 0) return [];
  // Exits 1 when none are ignored. The names matched the pattern above, so none holds a newline.
  try {
    const output = await git(['check-ignore', '--', ...names], {
      cwd: root,
      env,
    });
    return output.split('\n').filter(Boolean);
  } catch {
    return [];
  }
}

async function isRegularFile(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isFile();
  } catch {
    return false;
  }
}
