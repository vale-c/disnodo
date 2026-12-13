import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { agentName, agentProvider } from '@shared/agents';
import type { TerminalSessionId } from '@shared/terminal';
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
  environment: () => Promise<NodeJS.ProcessEnv>,
): TerminalLauncher {
  return async ({
    workspaceId,
    size,
    agent,
    prompt,
    handoffFrom,
    withAttachments,
    resume,
    install,
  }) => {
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
    return {
      id,
      workspaceId,
      cwd,
      size,
      baseEnv,
      ...(agent === undefined
        ? {}
        : {
            command: agentLaunch(agent, shell, {
              command: command ?? undefined,
              extra: agentWords(preferences, agent),
              prompt,
              sessionId,
              resume: resume !== undefined,
            }),
            agent,
            ...(sessionId !== undefined && { resumeId: sessionId }),
            ...(agent === 'codex' &&
              sessionId === undefined && {
                findResumeId: ({ since, claimed }) =>
                  findCodexSession({
                    home: baseEnv['CODEX_HOME'] ?? join(homedir(), '.codex'),
                    cwd,
                    since,
                    claimed,
                  }),
              }),
          }),
    };
  };
}
