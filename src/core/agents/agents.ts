import { homedir } from 'node:os';
import { join } from 'node:path';
import { agentProvider, agentProviders, type AgentId, type AgentInfo } from '@shared/agents';
import { codexModels } from './codex-models';
import { findOnPath } from '../process/path';
import { shellQuote } from '../process/shell';

/** The first of the agent's commands that is an executable on `env`'s PATH, if any. */
export async function agentCommand(env: NodeJS.ProcessEnv, id: AgentId): Promise<string | null> {
  for (const command of agentProvider(id).commands) {
    if (await findOnPath(env, command)) return command;
  }
  return null;
}

/** The agents with a command on `env`'s PATH, in the registry's order. */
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

/**
 * The launch shell's last argument, which it takes as $0. `ps` mangles prompts it prints
 * (newlines, tabs, non-ASCII), so where there is no procfs this plain word is what tells the
 * launch shell from the shell it later becomes.
 */
export const launchMarker = 'disnodo-agent';
/** The name an install runs under, as `launchMarker` is for agents. */
export const installMarker = 'disnodo-install';

/**
 * Runs the agent's own install command in the user's interactive shell, where they watch it and
 * can stop it, then stays a shell, so they can sign in or try it there.
 */
export function installLaunch(
  id: AgentId,
  shell: { readonly file: string; readonly args: readonly string[] },
): AgentLaunch['command'] {
  const provider = agentProvider(id);
  if (!provider.install) throw new Error(`Disnodo has no install command for ${provider.name}.`);
  const reopen = [shell.file, ...shell.args].map(shellQuote).join(' ');
  // A piped download that fails still ends the pipe with success, so the end says only that
  // the command finished; Check again is what tells whether it worked.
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
  /** A prompt the agent cannot take on its command line, to paste once it is ready. */
  readonly paste: string | undefined;
}

/**
 * Runs `command`, the agent's executable, through the user's interactive
 * shell, so it sees the same aliases, functions and PATH as in their own
 * terminal and gets a job of its own in the foreground. When the agent exits,
 * the terminal becomes a shell in the same directory.
 */
export function agentLaunch(
  id: AgentId,
  shell: { readonly file: string; readonly args: readonly string[] },
  options: {
    readonly command?: string | undefined;
    readonly extra?: readonly string[];
    readonly prompt?: string | undefined;
    /** The agent's own session id: the one it starts under, or the one to resume. */
    readonly sessionId?: string | undefined;
    /** Picks up the session `sessionId` names instead of starting one; takes no prompt. */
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
  // A prompt that starts with a dash would be read as an option.
  const word = prompt?.startsWith('-') ? ` ${prompt}` : prompt;
  const promptWords =
    !word || provider.prompt.kind === 'none'
      ? []
      : provider.prompt.kind === 'flag'
        ? [provider.prompt.flag, word]
        : [word];
  const reopen = [shell.file, ...shell.args].map(shellQuote).join(' ');
  const line = [
    options.command ?? provider.commands[0],
    ...[...(provider.leadingArgs ?? []), ...session, ...(options.extra ?? []), ...promptWords].map(
      shellQuote,
    ),
  ].join(' ');
  return {
    command: {
      file: shell.file,
      args: [...shell.args, '-i', '-c', `${line}; exec ${reopen}`, launchMarker],
      name: provider.name,
    },
    paste: prompt && provider.prompt.kind === 'none' ? prompt : undefined,
  };
}
