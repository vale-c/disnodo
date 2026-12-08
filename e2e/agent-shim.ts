import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { testShellEnv } from './terminal-helpers';

export const statusAgentCommand = `'${process.execPath}' '${join(process.cwd(), 'e2e/fixtures/status-agent.mjs')}'`;

const codexAgent = join(process.cwd(), 'e2e/fixtures/codex-agent.mjs');

/**
 * Makes `claude` resolve to `command`, by default the status fixture, and `codex` to the Codex
 * fixture, through the login shell's PATH, as the app finds the real ones. `commands` adds
 * other stand-ins, by name, as shell script bodies.
 */
export async function createAgentShim(
  command = statusAgentCommand,
  commands: Record<string, string> = {},
): Promise<{
  /** The folder the stand-ins live in, for files they read. */
  readonly bin: string;
  readonly env: Record<string, string>;
  remove(): Promise<void>;
}> {
  const bin = await mkdtemp(join(tmpdir(), 'disnodo-bin-'));
  try {
    const script = async (file: string, body: string) => {
      await writeFile(join(bin, file), `#!/bin/sh\n${body}\n`);
      await chmod(join(bin, file), 0o755);
    };
    await script('claude', `exec ${command} "$@"`);
    await script('codex', `exec '${process.execPath}' '${codexAgent}' "$@"`);
    for (const [name, body] of Object.entries(commands)) await script(name, body);
    await script(
      'login-shell',
      `PATH='${bin}':"$PATH"; export PATH\nexec '${testShellEnv.SHELL}' "$@"`,
    );
  } catch (error) {
    await rm(bin, { recursive: true, force: true });
    throw error;
  }
  return {
    bin,
    env: { ...testShellEnv, SHELL: join(bin, 'login-shell') },
    remove: () => rm(bin, { recursive: true, force: true }),
  };
}
