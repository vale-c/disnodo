import { corepackCommands, type MissingTool } from '@shared/missing-tool';
import { findOnPath } from '../process/path';

/** The exit code POSIX shells report for a command they could not find. */
export const commandNotFound = 127;

/** How much of the end of the output is searched for the shell's complaint. */
const tailLength = 4096;

/**
 * The command a shell reported it could not find, from the end of `output`:
 * dash's `sh: 1: pnpm: not found`, bash's `bash: line 1: pnpm: command not
 * found` and zsh's `zsh: command not found: pnpm`. The last report wins.
 */
export function notFoundCommand(output: string): string | undefined {
  let found: string | undefined;
  for (const line of output.slice(-tailLength).split(/\r?\n/)) {
    const match =
      /: ([^\s:]+): (?:command )?not found\s*$/.exec(line) ??
      /command not found: (\S+)\s*$/.exec(line);
    if (match?.[1]) found = match[1];
  }
  return found;
}

/** The tool as missing, with whether corepack on `env`'s PATH would provide it. */
export async function missingTool(
  command: string,
  source: MissingTool['source'],
  env: NodeJS.ProcessEnv,
): Promise<MissingTool> {
  const corepack =
    corepackCommands.has(command) && (await findOnPath(env, 'corepack')) !== undefined;
  return { command, source, corepack };
}
