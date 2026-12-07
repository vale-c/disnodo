import { agentNames, type AgentId, type AgentInfo } from '@shared/workspace';
import { findOnPath } from '../process/path';
import { shellQuote } from '../process/shell';

/** Agent CLIs Disnodo can start. Each brings its own sign-in and permission model. */
const agentCommands: Readonly<Record<AgentId, string>> = {
  claude: 'claude',
  codex: 'codex',
};

/** The agents whose command is an executable on `env`'s PATH, in a stable order. */
export async function availableAgents(env: NodeJS.ProcessEnv): Promise<AgentInfo[]> {
  const found: AgentInfo[] = [];
  for (const [id, command] of Object.entries(agentCommands) as [AgentId, string][]) {
    if (await findOnPath(env, command)) found.push({ id, name: agentNames[id] });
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
  extra: readonly string[] = [],
): { file: string; args: string[]; name: string } {
  const reopen = [shell.file, ...shell.args].map(shellQuote).join(' ');
  const command = [agentCommands[id], ...extra.map(shellQuote)].join(' ');
  return {
    file: shell.file,
    args: [...shell.args, '-i', '-c', `${command}; exec ${reopen}`],
    name: agentNames[id],
  };
}
