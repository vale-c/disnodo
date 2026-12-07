import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { testShellEnv } from './terminal-helpers';

/** The stand-in agent CLI: it reports its status with OSC 7501, and each line it reads is a command. */
export const statusAgentFixture = join(process.cwd(), 'e2e/fixtures/status-agent.mjs');

/** The fixture as a command a shell can run. */
export const statusAgentCommand = `'${process.execPath}' '${statusAgentFixture}'`;

export interface AgentShim {
  /** Environment for `launchApp`: a login shell that finds `claude`. */
  readonly env: Record<string, string>;
  remove(): Promise<void>;
}

/**
 * Makes `claude` resolve to the status fixture, the way the app's own start
 * view finds the real one: through the login shell's PATH. The app itself
 * starts without the shim on PATH. Only a session started as an agent has
 * reports Disnodo can vouch for, so tests that need an agent go through this.
 */
export async function createAgentShim(): Promise<AgentShim> {
  const bin = await mkdtemp(join(tmpdir(), 'disnodo-bin-'));
  try {
    const script = async (file: string, body: string) => {
      await writeFile(join(bin, file), `#!/bin/sh\n${body}\n`);
      await chmod(join(bin, file), 0o755);
    };
    await script('claude', `exec ${statusAgentCommand}`);
    await script(
      'login-shell',
      `PATH='${bin}':"$PATH"; export PATH\nexec '${testShellEnv.SHELL}' "$@"`,
    );
  } catch (error) {
    await rm(bin, { recursive: true, force: true });
    throw error;
  }
  return {
    env: { ...testShellEnv, SHELL: join(bin, 'login-shell') },
    remove: () => rm(bin, { recursive: true, force: true }),
  };
}
