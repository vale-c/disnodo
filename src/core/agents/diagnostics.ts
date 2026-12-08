import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, delimiter, isAbsolute, join } from 'node:path';
import {
  agentProviders,
  type ProviderDiagnosis,
  type ProviderInstall,
  type ProviderVersion,
} from '@shared/agents';
import { findOnPath } from '../process/path';

const versionTimeoutMs = 5000;
const outputLimit = 16 * 1024;
/** How long an exit waits for output: a process it left behind may hold the pipes open. */
const drainMs = 250;

/**
 * Every provider in the registry, with whether its command is on `env`'s PATH (the login
 * shell's, as Disnodo launches agents) and, where it is, what its `--version` says.
 */
export async function diagnoseProviders(
  env: NodeJS.ProcessEnv,
  timeoutMs = versionTimeoutMs,
): Promise<ProviderDiagnosis[]> {
  return Promise.all(
    agentProviders.map(async ({ id, name, commands }) => ({
      id,
      name,
      install: await diagnoseInstall(env, commands, timeoutMs),
    })),
  );
}

async function diagnoseInstall(
  env: NodeJS.ProcessEnv,
  commands: readonly [string, ...string[]],
  timeoutMs: number,
): Promise<ProviderInstall> {
  for (const command of commands) {
    const path = await findOnPath(env, command);
    if (path) {
      return { kind: 'found', command, path, version: await probeVersion(path, env, timeoutMs) };
    }
  }
  const [command] = commands;
  const blocked = await findNonExecutable(env, command);
  if (blocked) {
    return {
      kind: 'missing',
      command,
      reason: `${blocked} is not executable.`,
      fix: `Run chmod +x ${blocked}, then restart Disnodo.`,
    };
  }
  return {
    kind: 'missing',
    command,
    reason: `${command} is not on your login shell's PATH.`,
    fix: 'Install it, or add its folder to PATH in your shell profile, then restart Disnodo.',
  };
}

/** A file called `command` on PATH that would run if it were executable. */
async function findNonExecutable(
  env: NodeJS.ProcessEnv,
  command: string,
): Promise<string | undefined> {
  for (const directory of (env['PATH'] ?? '').split(delimiter).filter(isAbsolute)) {
    const file = join(directory, command);
    try {
      if (!(await stat(file)).isFile()) continue;
      await access(file, constants.X_OK);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EACCES') return file;
    }
  }
  return undefined;
}

/**
 * Runs `file --version`, with no shell and no input, in a process group of its own that a
 * timeout ends whole. Only a version-looking word counts as known.
 */
export function probeVersion(
  file: string,
  env: NodeJS.ProcessEnv,
  timeoutMs = versionTimeoutMs,
): Promise<ProviderVersion> {
  const call = `${basename(file)} --version`;
  return new Promise((resolve) => {
    let settled = false;
    let output = '';
    let errors = '';
    const finish = (version: ProviderVersion) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(version);
    };
    const child = spawn(file, ['--version'], {
      cwd: homedir(),
      env: { ...env, NO_COLOR: '1' },
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const timer = setTimeout(() => {
      try {
        if (child.pid !== undefined) process.kill(-child.pid, 'SIGKILL');
      } catch {
        // Already gone.
      }
      finish({ kind: 'unknown', reason: `${call} did not answer within ${timeoutMs / 1000} s.` });
    }, timeoutMs);
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      output = (output + chunk).slice(0, outputLimit);
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      errors = (errors + chunk).slice(0, outputLimit);
    });
    child.once('error', (error) => {
      finish({ kind: 'unknown', reason: `${call} could not start: ${error.message}` });
    });
    child.once('exit', (code, signal) => {
      setTimeout(() => {
        if (code !== 0) {
          const said = firstLine(errors) || firstLine(output);
          const how = code === null ? `ended by ${signal ?? 'a signal'}` : `exited with ${code}`;
          finish({ kind: 'unknown', reason: `${call} ${how}${said ? `: ${said}` : '.'}` });
          return;
        }
        const text = versionIn(output) ?? versionIn(errors);
        finish(
          text
            ? { kind: 'known', text }
            : { kind: 'unknown', reason: `${call} printed no version.` },
        );
      }, drainMs);
    });
  });
}

// eslint-disable-next-line no-control-regex
const ansi = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;

/** The first version-looking word in `text`: 2.1.3, v0.42.0, 1.0.0-beta.2. */
export function versionIn(text: string): string | undefined {
  return /\bv?(\d+\.\d+(?:\.\d+)?(?:[-+][0-9A-Za-z.-]+)?)\b/.exec(text.replace(ansi, ''))?.[1];
}

function firstLine(text: string): string {
  const line = text.replace(ansi, '').trim().split('\n')[0]?.trim() ?? '';
  return line.length > 120 ? `${line.slice(0, 119)}…` : line;
}
