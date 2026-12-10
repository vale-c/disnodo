export interface MissingTool {
  readonly command: string;
  /** `output`: setup or the service reported it not found. */
  readonly source:
    | { readonly kind: 'packageManager' }
    | { readonly kind: 'lockfile'; readonly file: string }
    | { readonly kind: 'default' }
    | { readonly kind: 'output' };
  /** Corepack is on PATH and provides this command once enabled. */
  readonly corepack: boolean;
}

export const corepackCommands: ReadonlySet<string> = new Set(['pnpm', 'yarn']);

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

export function runsCommand(line: string, command: string): boolean {
  return line.split(/\s+/)[0] === command;
}
