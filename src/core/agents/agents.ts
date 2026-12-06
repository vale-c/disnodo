import { constants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import type { AgentId, AgentInfo } from '@shared/workspace';
import { shellQuote } from '../process/shell';

/** Agent CLIs Disnodo can start. Each brings its own sign-in and permission model. */
const agents: Readonly<Record<AgentId, { readonly name: string; readonly command: string }>> = {
  claude: { name: 'Claude Code', command: 'claude' },
  codex: { name: 'Codex', command: 'codex' },
};

/** The agents whose command is an executable on `env`'s PATH, in a stable order. */
export async function availableAgents(env: NodeJS.ProcessEnv): Promise<AgentInfo[]> {
  const directories = (env['PATH'] ?? '').split(delimiter).filter(Boolean);
  const found: AgentInfo[] = [];
  for (const [id, agent] of Object.entries(agents) as [AgentId, (typeof agents)[AgentId]][]) {
    for (const directory of directories) {
      if (await isExecutable(join(directory, agent.command))) {
        found.push({ id, name: agent.name });
        break;
      }
    }
  }
  return found;
}

/**
 * Runs the agent through the user's interactive shell, so it sees the same
 * aliases, functions and PATH as in their own terminal and gets a job of its
 * own in the foreground. When the agent exits, the terminal becomes a shell
 * in the same directory.
 */
export function agentLaunch(
  id: AgentId,
  shell: { readonly file: string; readonly args: readonly string[] },
): { file: string; args: string[]; name: string } {
  const agent = agents[id];
  const reopen = [shell.file, ...shell.args].map(shellQuote).join(' ');
  return {
    file: shell.file,
    args: [...shell.args, '-i', '-c', `${agent.command}; exec ${reopen}`],
    name: agent.name,
  };
}

async function isExecutable(file: string): Promise<boolean> {
  try {
    if (!(await stat(file)).isFile()) return false;
    await access(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}
