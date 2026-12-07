import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { addWorktree, git } from '../git/git';
import { recipePath, type Recipe } from './recipe';

/** Git that ignores the developer's configuration and identity. */
export const gitEnv: NodeJS.ProcessEnv = {
  PATH: process.env['PATH'],
  HOME: tmpdir(),
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Disnodo Test',
  GIT_AUTHOR_EMAIL: 'test@disnodo.invalid',
  GIT_COMMITTER_NAME: 'Disnodo Test',
  GIT_COMMITTER_EMAIL: 'test@disnodo.invalid',
};

/** An HTTP service that reports where it runs and the copied secret. */
const serverSource = `
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
const port = Number(process.env.PORT);
createServer((request, response) => {
  response.end(JSON.stringify({ cwd: process.cwd(), port, secret: readFileSync('.env', 'utf8').trim() }));
}).listen(port, '127.0.0.1');
`;

export const fixtureRecipe: Recipe = {
  setup: 'echo setup-ran > setup.marker',
  run: `"${process.execPath}" server.mjs`,
  files: ['.env'],
};

export interface Fixture {
  readonly root: string;
  readonly project: string;
  worktree(name: string): Promise<string>;
  writeRecipe(recipe: Recipe): Promise<void>;
  remove(): Promise<void>;
}

/** A disposable repository with a committed service and an ignored .env. */
export async function createFixture(): Promise<Fixture> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'disnodo-env-')));
  const project = join(root, 'project');
  await mkdir(project);
  const run = (args: string[], cwd = project) => git(args, { cwd, env: gitEnv });
  await run(['init', '--quiet', '--initial-branch=main']);
  await run(['config', 'commit.gpgsign', 'false']);
  await writeFile(join(project, 'server.mjs'), serverSource);
  await writeFile(join(project, 'README.md'), 'fixture\n');
  await writeFile(join(project, '.gitignore'), '.env\n*.marker\n');
  await run(['add', '.']);
  await run(['commit', '--quiet', '-m', 'fixture']);
  await writeFile(join(project, '.env'), 'fixture-secret\n');

  const writeRecipe = async (recipe: Recipe) => {
    const file = join(project, recipePath);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify(recipe));
  };
  await writeRecipe(fixtureRecipe);

  return {
    root,
    project,
    writeRecipe,
    async worktree(name) {
      const path = join(root, name);
      await addWorktree(project, path, name, { env: gitEnv });
      return path;
    },
    remove: () => rm(root, { recursive: true, force: true }),
  };
}

export async function listen(port: number, host = '127.0.0.1'): Promise<Server> {
  const server = createServer((socket) => socket.end('other'));
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  return server;
}

export async function hashFile(path: string): Promise<string> {
  return createHash('sha256')
    .update(await readFile(path))
    .digest('hex');
}

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Asks the OS for a currently free port on `host`. Nothing reserves it: a
 * caller must still handle a bind failure.
 */
export async function findFreePort(host = '127.0.0.1'): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, host, resolve);
  });
  const address = server.address();
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
  });
  if (address === null || typeof address === 'string') throw new Error('No port assigned');
  return address.port;
}
