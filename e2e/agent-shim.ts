import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { testShellEnv } from './terminal-helpers';

export const statusAgentFixture = join(process.cwd(), 'e2e/fixtures/status-agent.mjs');

export const statusAgentCommand = `'${process.execPath}' '${statusAgentFixture}'`;

/** One start of a stand-in editor: the process it became, and what it was given. */
export interface EditorStart {
  readonly pid: number;
  readonly launcher: string;
  readonly args: readonly string[];
  readonly cwd: string;
}

export interface AgentShim {
  readonly env: Record<string, string>;
  /** Every start of a stand-in editor so far, in order. */
  editorStarts(): Promise<EditorStart[]>;
  remove(): Promise<void>;
}

/**
 * Makes `claude` resolve to the status fixture through the login shell's PATH,
 * as the app finds the real one. Each of `editors` is a launcher name that resolves to a
 * stand-in, ahead of any real editor of that name: it records how it was started and stays
 * alive for a while, as an editor's window would.
 */
export async function createAgentShim(editors: readonly string[] = []): Promise<AgentShim> {
  const bin = await mkdtemp(join(tmpdir(), 'disnodo-bin-'));
  const starts = join(bin, 'editor-starts');
  try {
    const script = async (file: string, body: string) => {
      await writeFile(join(bin, file), `#!/bin/sh\n${body}\n`);
      await chmod(join(bin, file), 0o755);
    };
    await script('claude', `exec ${statusAgentCommand}`);
    for (const editor of editors) {
      await script(
        editor,
        // One line per start, written whole. Tabs separate the fields, and each argument after.
        `{ printf '%s\\t%s\\t%s' "$$" '${editor}' "$PWD"; printf '\\t%s' "$@"; printf '\\n'; } >> '${starts}'\nexec sleep 30`,
      );
    }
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
    async editorStarts() {
      const lines = (await readFile(starts, 'utf8').catch(() => '')).split('\n').filter(Boolean);
      return lines.map((line) => {
        const [pid = '', launcher = '', cwd = '', ...args] = line.split('\t');
        return { pid: Number(pid), launcher, cwd, args };
      });
    },
    remove: () => rm(bin, { recursive: true, force: true }),
  };
}
