import { homedir } from 'node:os';
import { join } from 'node:path';
import { agentProvider, agentProviders, type AgentId, type AgentInfo } from '@shared/agents';
import { codexModels } from './codex-models';
import { findOnPath, shellQuote } from '../process/path';

export async function agentCommand(env: NodeJS.ProcessEnv, id: AgentId): Promise<string | null> {
  for (const command of agentProvider(id).commands) {
    if (await findOnPath(env, command)) return command;
  }
  return null;
}

export async function availableAgents(env: NodeJS.ProcessEnv): Promise<AgentInfo[]> {
  const found = await Promise.all(
    agentProviders.map(async (provider): Promise<AgentInfo | null> => {
      if ('retired' in provider || !(await agentCommand(env, provider.id))) return null;
      const models =
        provider.id === 'codex'
          ? await codexModels(env['CODEX_HOME'] ?? join(homedir(), '.codex'))
          : ('model' in provider && 'choices' in provider.model && provider.model.choices) || [];
      return { id: provider.id, name: provider.name, models };
    }),
  );
  return found.filter((agent) => agent !== null);
}

/** The launch shell's $0: without procfs, `ps` mangles prompts, so this word tells it from the shell it becomes. */
const launchMarker = 'disnodo-agent';
const installMarker = 'disnodo-install';

export function installLaunch(
  id: AgentId,
  shell: { readonly file: string; readonly args: readonly string[] },
): AgentLaunch['command'] {
  const provider = agentProvider(id);
  if (!provider.install) throw new Error(`Disnodo has no install command for ${provider.name}.`);
  const reopen = [shell.file, ...shell.args].map(shellQuote).join(' ');
  // A failed piped download still succeeds, so the message says only that it finished.
  const done = shellQuote('\nFinished. Back in Disnodo, open Settings and choose Check again.\n');
  return {
    file: shell.file,
    args: [
      ...shell.args,
      '-i',
      '-c',
      `${provider.install}; printf '%s' ${done}; exec ${reopen}`,
      installMarker,
    ],
    name: `Install ${provider.name}`,
  };
}

export interface AgentLaunch {
  readonly command: { readonly file: string; readonly args: string[]; readonly name: string };
  /** Pasted once the agent is ready, when its command line cannot take it. */
  readonly paste: string | undefined;
}

/** Through the user's interactive shell, for their aliases and PATH. */
export function agentLaunch(
  id: AgentId,
  shell: { readonly file: string; readonly args: readonly string[] },
  options: {
    readonly command?: string | undefined;
    readonly extra?: readonly string[];
    readonly prompt?: string | undefined;
    readonly sessionId?: string | undefined;
    readonly resume?: boolean;
  } = {},
): AgentLaunch {
  const provider = agentProvider(id);
  const { sessionId, resume = false } = options;
  const prompt = resume ? undefined : options.prompt;
  if (resume && sessionId === undefined) throw new Error('An agent resumes only by a session id.');
  const session =
    sessionId === undefined
      ? []
      : ((resume ? provider.resume?.words(sessionId) : provider.resume?.assign?.(sessionId)) ?? []);
  // A leading dash would read as an option.
  const word = prompt?.startsWith('-') ? ` ${prompt}` : prompt;
  const promptWords =
    !word || provider.prompt.kind === 'none'
      ? []
      : provider.prompt.kind === 'flag'
        ? [provider.prompt.flag, word]
        : [word];
  // A resume that fails must not leave a shell in the agent's place: the session ends instead.
  const after = resume ? 'exit' : `exec ${[shell.file, ...shell.args].map(shellQuote).join(' ')}`;
  const line = [
    options.command ?? provider.commands[0],
    ...[...(provider.leadingArgs ?? []), ...session, ...(options.extra ?? []), ...promptWords].map(
      shellQuote,
    ),
  ].join(' ');
  return {
    command: {
      file: shell.file,
      args: [...shell.args, '-i', '-c', `${line}; ${after}`, launchMarker],
      name: provider.name,
    },
    paste: prompt && provider.prompt.kind === 'none' ? prompt : undefined,
  };
}
