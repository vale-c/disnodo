import { useState } from 'react';
import { canResume, type AgentId, type AgentInfo } from '@shared/agents';
import { hasHandoffSource } from '@shared/handoff';
import type { CommandResult, CreateTerminalRequest } from '@shared/ipc';
import type { TerminalSessionInfo } from '@shared/terminal';
import type { WorkspaceId, WorkspaceInfo } from '@shared/workspace';
import type { RowAction } from '../ui/RowMenu';
import { sessionActionTitles } from './actions';
import { HandOff } from './HandOff';

export const initialSize = { cols: 80, rows: 24 };

interface SessionActionsOptions {
  readonly workspace: WorkspaceInfo | undefined;
  readonly workspaces: readonly WorkspaceInfo[];
  readonly agents: readonly AgentInfo[];
  readonly attempt: (
    command: Promise<CommandResult<TerminalSessionInfo>>,
  ) => Promise<TerminalSessionInfo | undefined>;
  readonly onStarted: (session: TerminalSessionInfo) => void;
  readonly onFocus: () => void;
  readonly onSelect: (id: WorkspaceId) => void;
  readonly onOpenHandOff: () => void;
}

export function useSessionActions({
  workspace,
  workspaces,
  agents,
  attempt,
  onStarted,
  onFocus,
  onSelect,
  onOpenHandOff,
}: SessionActionsOptions) {
  const [source, setSource] = useState<TerminalSessionInfo>();
  const targets = (agent: AgentId) => agents.filter(({ id }) => id !== agent);

  const create = async (
    workspaceId: WorkspaceId,
    request: Omit<CreateTerminalRequest, 'workspaceId' | 'size'>,
  ) => {
    const result = await window.disnodo.terminal.create({
      workspaceId,
      size: initialSize,
      ...request,
    });
    if (result.ok) onStarted(result.value);
    return result;
  };

  const startSession = async (
    workspaceId: WorkspaceId,
    request: Omit<CreateTerminalRequest, 'workspaceId' | 'size'>,
  ) => (await attempt(create(workspaceId, request)))?.id;

  const newSession = async (agent?: AgentId) => {
    if (workspace && (await startSession(workspace.id, { agent }))) onFocus();
  };

  const reopenOf = (session: TerminalSessionInfo) =>
    workspace && session.status.kind !== 'running' && canResume(session)
      ? () => {
          void startSession(workspace.id, { resume: session.id }).then((started) => {
            if (started) onFocus();
          });
        }
      : undefined;

  const handoffActions = (session: TerminalSessionInfo): RowAction<'handoff'>[] => {
    const owner = workspaces.find(({ id }) => id === session.workspaceId);
    if (
      !hasHandoffSource(session) ||
      !owner ||
      owner.archived ||
      owner.checkout.kind !== 'ready' ||
      !targets(session.agent).length
    ) {
      return [];
    }
    return [
      {
        id: 'handoff',
        title: sessionActionTitles.handoff,
        run: () => {
          onOpenHandOff();
          setSource(session);
        },
      },
    ];
  };

  const handoffDialog = hasHandoffSource(source) && (
    <HandOff
      source={source.id}
      from={source.agent}
      targets={targets(source.agent)}
      onStart={async (agent, prompt) => {
        const result = await create(source.workspaceId, { agent, prompt, handoffFrom: source.id });
        if (result.ok) {
          setSource(undefined);
          if (source.workspaceId !== workspace?.id) onSelect(source.workspaceId);
          else onFocus();
        }
        return result;
      }}
      onClose={() => {
        setSource(undefined);
        onFocus();
      }}
    />
  );
  return { startSession, newSession, reopenOf, handoffActions, handoffDialog };
}
