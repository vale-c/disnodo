import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { testShellEnv } from './launch';

const fixture = (name: string) =>
  `'${process.execPath}' '${join(process.cwd(), 'e2e/fixtures', name)}'`;
export const statusAgentCommand = fixture('status-agent.mjs');

export interface AgentShimOptions {
  /** What `claude` runs, by default the status fixture. */
  readonly claude?: string;
  /** Other stand-ins, by name, as shell script bodies. */
  readonly commands?: Record<string, string>;
}

export interface AgentShim {
  /** The stand-ins' folder, also where a test's fixtures write. */
  readonly dir: string;
  readonly env: Record<string, string>;
  /** The arguments of each Codex run, and where the last new one recorded its session id. */
  codexRuns(): Promise<string[][]>;
  readonly codexIdFile: string;
  readonly codexHome: string;
  remove(): Promise<void>;
}

/**
 * Puts `claude` and `codex` stand-ins on the login shell's PATH only, where the app finds the real
 * ones.
 */
export async function createAgentShim({
  claude = statusAgentCommand,
  commands = {},
}: AgentShimOptions = {}): Promise<AgentShim> {
  const dir = await mkdtemp(join(tmpdir(), 'disnodo-bin-'));
  const codexLog = join(dir, 'codex-args.jsonl');
  try {
    const script = async (file: string, body: string) => {
      await writeFile(join(dir, file), `#!/bin/sh\n${body}\n`);
      await chmod(join(dir, file), 0o755);
    };
    await script('claude', `exec ${claude} "$@"`);
    await script('codex', `exec ${fixture('codex-agent.mjs')} "$@"`);
    for (const [name, body] of Object.entries(commands)) await script(name, body);
    await script(
      'login-shell',
      `PATH='${dir}':"$PATH"; export PATH\nexec '${testShellEnv.SHELL}' "$@"`,
    );
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
  const codexHome = join(dir, 'codex-home');
  return {
    dir,
    env: { SHELL: join(dir, 'login-shell'), CODEX_HOME: codexHome, CODEX_ARGS_LOG: codexLog },
    codexRuns: async () =>
      (await readFile(codexLog, 'utf8').catch(() => ''))
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as string[]),
    codexIdFile: `${codexLog}.id`,
    codexHome,
    remove: () => rm(dir, { recursive: true, force: true }),
  };
}
