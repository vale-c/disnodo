import { constants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { basename, delimiter, isAbsolute, join } from 'node:path';
import {
  agentProviders,
  type ProviderDiagnosis,
  type ProviderInstall,
  type ProviderVersion,
} from '@shared/agents';
import { OwnedProcess } from '../process/owned-process';
import { findOnPath } from '../process/path';

const versionTimeoutMs = 5000;
const outputLimit = 16 * 1024;

/**
 * Every provider in the registry, with whether its command is on `env`'s PATH (the login
 * shell's, as Disnodo launches agents) and, where it is, what its `--version` says.
 */
export async function diagnoseProviders(
  env: NodeJS.ProcessEnv,
  timeoutMs = versionTimeoutMs,
): Promise<ProviderDiagnosis[]> {
  return Promise.all(
    agentProviders
      .filter((provider) => !('retired' in provider))
      .map(async ({ id, name, commands }) => ({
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
      fix: `Run chmod +x ${blocked}, then choose Check again.`,
    };
  }
  return {
    kind: 'missing',
    command,
    reason: `${command} is not on your login shell's PATH.`,
    fix: 'Install it, or add its folder to PATH in your shell profile, then choose Check again.',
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
 * Runs `file --version` with no input as an owned process, so a call that hangs, or leaves
 * something running, has its whole process group stopped, and nothing outlives Disnodo. Only
 * a version-looking word counts as known.
 */
export async function probeVersion(
  file: string,
  env: NodeJS.ProcessEnv,
  timeoutMs = versionTimeoutMs,
): Promise<ProviderVersion> {
  const call = `${basename(file)} --version`;
  let owned: OwnedProcess;
  try {
    owned = await OwnedProcess.start({
      command: `${shellQuote(file)} --version`,
      cwd: homedir(),
      env: definedEnv({ ...env, NO_COLOR: '1' }),
    });
  } catch (error) {
    return {
      kind: 'unknown',
      reason: `${call} could not start: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  const cancel = new AbortController();
  const exit = await Promise.race([
    owned.exited,
    delay(timeoutMs, undefined, { signal: cancel.signal }).catch(() => undefined),
  ]);
  cancel.abort();
  // Whatever the call started and left behind goes with it.
  await owned.stop({ graceMs: 500 }).catch(() => undefined);
  if (exit === undefined) {
    return { kind: 'unknown', reason: `${call} did not answer within ${timeoutMs / 1000} s.` };
  }
  const output = owned.output.slice(0, outputLimit);
  if (exit.code !== 0) {
    const said = firstLine(output);
    const how =
      exit.code === null ? `ended by ${exit.signal ?? 'a signal'}` : `exited with ${exit.code}`;
    return { kind: 'unknown', reason: `${call} ${how}${said ? `: ${said}` : '.'}` };
  }
  const text = versionIn(output);
  return text
    ? { kind: 'known', text }
    : { kind: 'unknown', reason: `${call} printed no version.` };
}

function shellQuote(text: string): string {
  return `'${text.replace(/'/g, `'\\''`)}'`;
}

function definedEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  return Object.fromEntries(
    Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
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
