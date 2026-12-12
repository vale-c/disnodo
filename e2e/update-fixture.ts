import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readlink,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { chromium, expect } from '@playwright/test';

const exec = promisify(execFile);

export const oldVersion = '1.0.0';
export const newVersion = '1.0.1';

export async function makeUpdateFixture() {
  const cache = join(homedir(), '.cache', 'agent-work');
  await mkdir(cache, { recursive: true });
  const dir = await mkdtemp(join(cache, 'disnodo-update-'));
  const checkout = join(dir, 'source');
  const installDir = join(dir, 'install');
  const current = join(installDir, 'Disnodo.AppImage');
  const userDataDir = join(dir, 'profile');
  const env = { XDG_CACHE_HOME: join(dir, 'cache') };
  const buildTemp = join(dir, 'tmp');
  const buildOptions = { cwd: checkout, env: { ...process.env, TMPDIR: buildTemp } };
  let release: { manifest: string; artifact: string } | undefined;
  let corrupt = false;
  const manifestName = process.arch === 'x64' ? 'latest-linux.yml' : 'latest-linux-arm64.yml';
  const imageArch = process.arch === 'x64' ? 'x86_64' : 'arm64';
  const server = createServer((request, response) => {
    const file = release;
    const path = request.url?.split('?')[0];
    if (file && path === `/${manifestName}`) {
      response.setHeader('Cache-Control', 'no-store');
      response.end(file.manifest);
    } else if (file && path?.endsWith('.AppImage')) {
      // Ignore Range so both a differential request and a fallback can use the real artifact.
      const stream = createReadStream(file.artifact);
      response.on('close', () => stream.destroy());
      void stat(file.artifact).then(
        ({ size }) => {
          response.setHeader('Content-Length', size);
          if (corrupt) {
            stream.once('data', (chunk) => {
              if (Buffer.isBuffer(chunk)) chunk[0] = (chunk[0] ?? 0) ^ 0xff;
            });
          }
          stream.pipe(response);
        },
        () => response.destroy(),
      );
      stream.on('error', () => response.destroy());
    } else {
      response.writeHead(404).end();
    }
  });
  const dispose = async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
    });
    await rm(dir, { recursive: true, force: true });
  };
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No update feed address');

    await Promise.all([mkdir(buildTemp), mkdir(installDir)]);
    await exec('git', ['clone', '--quiet', '--shared', process.cwd(), checkout]);
    await exec('pnpm', ['install', '--frozen-lockfile'], buildOptions);
    const config = {
      extends: './electron-builder.yml',
      publish: [
        {
          provider: 'generic',
          url: `http://127.0.0.1:${address.port}`,
          useMultipleRangeRequest: false,
        },
      ],
    };
    await writeFile(join(checkout, 'electron-builder.test.json'), JSON.stringify(config));
    const packagePath = join(checkout, 'package.json');
    const original = JSON.parse(await readFile(packagePath, 'utf8')) as Record<string, unknown>;
    const build = async (version: string) => {
      await writeFile(packagePath, JSON.stringify({ ...original, version }));
      await exec('pnpm', ['build'], buildOptions);
      const output = join(dir, version);
      await exec(
        'pnpm',
        [
          'electron-builder',
          '--linux',
          '--publish',
          'never',
          '--config',
          'electron-builder.test.json',
          `-c.directories.output=${output}`,
        ],
        buildOptions,
      );
      return {
        artifact: join(output, `Disnodo-${version}-linux-${imageArch}.AppImage`),
        manifest: await readFile(join(output, manifestName), 'utf8'),
      };
    };
    const previous = await build(oldVersion);
    const next = await build(newVersion);
    await copyFile(previous.artifact, current);
    release = previous;
    return {
      current,
      userDataDir,
      env,
      publish(corrupted = false) {
        release = next;
        corrupt = corrupted;
      },
      previousHash: await sha512(previous.artifact),
      nextHash: await sha512(next.artifact),
      dispose,
    };
  } catch (error) {
    await dispose();
    throw error;
  }
}

export async function sha512(file: string): Promise<string> {
  const hash = createHash('sha512');
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest('base64');
}

export async function debuggerPort(profile: string): Promise<string> {
  return (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0] ?? '';
}

export async function reconnect(profile: string, previousPort: string) {
  let port = previousPort;
  await expect
    .poll(async () => {
      port = await debuggerPort(profile).catch(() => '');
      if (!port || port === previousPort) return false;
      const response = await fetch(`http://127.0.0.1:${port}/json/version`).catch(() => null);
      return response?.ok ?? false;
    })
    .toBe(true);
  return chromium.connectOverCDP(`http://127.0.0.1:${port}`);
}

export async function profilePid(profile: string): Promise<number> {
  return Number((await readlink(join(profile, 'SingletonLock'))).split('-').at(-1));
}
