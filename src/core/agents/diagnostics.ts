import { constants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { basename } from 'node:path';
import {
  agentProviders,
  type ProviderDiagnosis,
  type ProviderInstall,
  type ProviderVersion,
} from '@shared/agents';
import { childEnvironment } from '../process/environment';
import { OwnedProcess } from '../process/owned-process';
import { findOnPath, pathCandidates, shellQuote } from '../process/path';

const versionTimeoutMs = 5000;
const outputLimit = 16 * 1024;

/** Each provider with whether its command is on PATH and, if so, its `--version`. */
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

async function findNonExecutable(
  env: NodeJS.ProcessEnv,
  command: string,
): Promise<string | undefined> {
  for (const file of pathCandidates(env, command)) {
    try {
      if (!(await stat(file)).isFile()) continue;
      await access(file, constants.X_OK);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EACCES') return file;
    }
  }
  return undefined;
}

/** Runs `file --version` as an owned process, so a hang or leftovers are stopped with the group. */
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
      env: childEnvironment({ ...env, NO_COLOR: '1' }),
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

// eslint-disable-next-line no-control-regex
const ansi = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;

export function versionIn(text: string): string | undefined {
  return /\bv?(\d+\.\d+(?:\.\d+)?(?:[-+][0-9A-Za-z.-]+)?)\b/.exec(text.replace(ansi, ''))?.[1];
}

function firstLine(text: string): string {
  const line = text.replace(ansi, '').trim().split('\n')[0]?.trim() ?? '';
  return line.length > 120 ? `${line.slice(0, 119)}…` : line;
}
