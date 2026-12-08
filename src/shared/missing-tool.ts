/** A command a recipe runs that is not on the PATH Disnodo runs commands with. */
export interface MissingTool {
  readonly command: string;
  /** What asks for it. `output`: setup or the service reported it not found. */
  readonly source:
    | { readonly kind: 'packageManager' }
    | { readonly kind: 'lockfile'; readonly file: string }
    | { readonly kind: 'default' }
    | { readonly kind: 'output' };
  /** Node's corepack is on PATH and provides this command once enabled. */
  readonly corepack: boolean;
}

/** The commands corepack provides once enabled. */
export const corepackCommands: ReadonlySet<string> = new Set(['pnpm', 'yarn']);

/** What is missing, why the project wants it and how to get it, in the window's and the log's words. */
export function explainMissingTool(tool: MissingTool): {
  readonly problem: string;
  readonly why: string | null;
  readonly fix: string;
} {
  const { command, source } = tool;
  return {
    problem: `${command} isn’t on the PATH Disnodo reads from your login shell.`,
    why:
      source.kind === 'packageManager'
        ? `package.json names it in packageManager.`
        : source.kind === 'lockfile'
          ? `The project has ${source.file}.`
          : source.kind === 'default'
            ? `The project has no packageManager field or lockfile, so it gets npm.`
            : null,
    fix: tool.corepack
      ? 'Run corepack enable in a terminal, then try again.'
      : `Install ${command}. If that adds a folder to your PATH, restart Disnodo.`,
  };
}

/** Whether a recipe command starts with `command`, so it fails without it. */
export function runsCommand(line: string, command: string): boolean {
  return line.split(/\s+/)[0] === command;
}
