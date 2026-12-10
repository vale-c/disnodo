import { corepackCommands, type MissingTool } from '@shared/missing-tool';
import { findOnPath } from '../process/path';

export const commandNotFound = 127;

const tailLength = 4096;

/** The last command a shell reported missing in `output`: dash `sh: 1: pnpm: not found`, bash `bash: line 1: pnpm: command not found`, zsh `zsh: command not found: pnpm`. */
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

export async function missingTool(
  command: string,
  source: MissingTool['source'],
  env: NodeJS.ProcessEnv,
): Promise<MissingTool> {
  const corepack =
    corepackCommands.has(command) && (await findOnPath(env, 'corepack')) !== undefined;
  return { command, source, corepack };
}
