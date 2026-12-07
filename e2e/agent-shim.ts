import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { testShellEnv } from './terminal-helpers';

export const statusAgentFixture = join(process.cwd(), 'e2e/fixtures/status-agent.mjs');

export const statusAgentCommand = `'${process.execPath}' '${statusAgentFixture}'`;

export interface AgentShim {
  readonly env: Record<string, string>;
  remove(): Promise<void>;
}

/**
 * Makes `claude` resolve to the status fixture through the login shell's PATH,
 * as the app finds the real one.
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
