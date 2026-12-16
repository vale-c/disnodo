import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { defaultAccount } from '@shared/accounts';
import { agentName, agentProvider } from '@shared/agents';
import type { TerminalSessionId } from '@shared/terminal';
import type { AccountStore } from '../core/agents/accounts';
import { agentCommand, agentLaunch, installLaunch } from '../core/agents/agents';
import { findCodexSession } from '../core/agents/codex-sessions';
import type { Preferences } from '../core/storage/preferences';
import { defaultShell } from '../core/terminal/environment';
import { WorkspaceError } from '../core/workspace/errors';
import type { WorkspaceManager } from '../core/workspace/manager';
import { agentWords } from './settings-bridge';
import type { TerminalLauncher } from './terminal-bridge';

export function terminalLauncher(
  workspaces: WorkspaceManager,
  preferences: Preferences,
  accounts: AccountStore,
  environment: () => Promise<NodeJS.ProcessEnv>,
): TerminalLauncher {
  return async ({
    workspaceId,
    size,
    agent,
    account,
    prompt,
    handoffFrom,
    withAttachments,
    resume,
    install,
  }) => {
    // Before anything waits, so a switch made meanwhile is for the next task.
    const chosen = agent && (account ?? accounts.active(agent));
    const baseEnv = await environment();
    const command = agent === undefined ? undefined : await agentCommand(baseEnv, agent);
    if (agent !== undefined && (handoffFrom !== undefined || withAttachments) && command === null) {
      throw new WorkspaceError(`${agentName(agent)} is no longer available.`);
    }
    const cwd = workspaces.taskPath(workspaceId);
    const shell = defaultShell(baseEnv, process.platform);
    // An agent that takes its session id from us starts under one, to be resumed by it.
    const assigns = agent !== undefined && agentProvider(agent).resume?.assign !== undefined;
    const sessionId =
      agent === undefined ? undefined : (resume?.id ?? (assigns ? randomUUID() : undefined));
    // A reopened session keeps its id.
    const id = resume?.session ?? (randomUUID() as TerminalSessionId);
    if (install !== undefined) {
      return { id, workspaceId, cwd, size, baseEnv, command: installLaunch(install, shell) };
    }
    if (agent === undefined || chosen === undefined) return { id, workspaceId, cwd, size, baseEnv };
    const launch = await accounts.launch(agent, chosen, baseEnv);
    return {
      id,
      workspaceId,
      cwd,
      size,
      baseEnv: launch.env,
      command: agentLaunch(agent, shell, {
        prefix: launch.prefix,
        command: command ?? undefined,
        extra: agentWords(preferences, agent),
        prompt,
        sessionId,
        resume: resume !== undefined,
      }),
      agent,
      confirm: () => {
        accounts.require(agent, chosen);
      },
      ...(launch.account !== defaultAccount && { account: launch.account }),
      ...(sessionId !== undefined && { resumeId: sessionId }),
      ...(agent === 'codex' &&
        sessionId === undefined && {
          findResumeId: ({ since, claimed }) =>
            findCodexSession({
              // Every account's conversations live in the default home.
              home: baseEnv['CODEX_HOME'] ?? join(homedir(), '.codex'),
              cwd,
              since,
              claimed,
            }),
        }),
    };
  };
}
