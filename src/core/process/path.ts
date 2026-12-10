import { constants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { delimiter, isAbsolute, join } from 'node:path';

/** The first executable `command` in an absolute directory of PATH; a relative entry would name another file wherever it is started. */
export async function findOnPath(
  env: NodeJS.ProcessEnv,
  command: string,
): Promise<string | undefined> {
  for (const file of pathCandidates(env, command)) {
    if (await isExecutable(file)) return file;
  }
  return undefined;
}

/** Quotes a value for a POSIX shell command line. */
export function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

export function pathCandidates(env: NodeJS.ProcessEnv, command: string): string[] {
  return (env['PATH'] ?? '')
    .split(delimiter)
    .filter(isAbsolute)
    .map((directory) => join(directory, command));
}

async function isExecutable(file: string): Promise<boolean> {
  try {
    if (!(await stat(file)).isFile()) return false;
    await access(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}
