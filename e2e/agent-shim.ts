import { chmod, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { testShellEnv } from './launch';

const fixture = (name: string) =>
  `'${process.execPath}' '${join(process.cwd(), 'e2e/fixtures', name)}'`;
export const statusAgentCommand = fixture('status-agent.mjs');

/** Every agent with a sign-in of its own to read and change; see `account-cli.mjs`. */
export const accountCommands = Object.fromEntries(
  Object.entries({ claude: 'claude', codex: 'codex', grok: 'grok', antigravity: 'agy' }).map(
    ([agent, command]) => [
      command,
      `case "$1" in
auth|login|logout|models|--no-daemon) exec ${fixture('account-cli.mjs')} ${agent} "$@";;
usage|agent) echo 'Please sign in to view account usage' >&2; exit 1;;
--version) echo '9.9.9'; exit;;
*) exec ${statusAgentCommand} "$@";;
esac`,
    ],
  ),
);

export interface AgentShimOptions {
  readonly claude?: string;
  readonly commands?: Record<string, string>;
}

export interface AgentShim {
  readonly dir: string;
  readonly env: Record<string, string>;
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
  // The app names attached files by their real path, and macOS's temporary folder is behind a symlink.
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'disnodo-bin-')));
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
    env: {
      SHELL: join(dir, 'login-shell'),
      CODEX_HOME: codexHome,
      CODEX_ARGS_LOG: codexLog,
      // A real Grok or Antigravity on PATH must find no sign-in to ask about.
      GROK_HOME: join(dir, 'grok-home'),
      DBUS_SESSION_BUS_ADDRESS: 'disabled:',
    },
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
