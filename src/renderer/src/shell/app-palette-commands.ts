import { slotCommand, type AppCommandId } from '@shared/keymap';
import type { TerminalSessionId, TerminalSessionInfo } from '@shared/terminal';
import type { ProjectInfo, WorkspaceId, WorkspaceInfo } from '@shared/workspace';
import { shortcutLabel } from '../platform';
import { slotOf } from '../workspace/slots';
import type { PaletteCommand } from './CommandPalette';

export function navigationCommands(
  order: readonly WorkspaceInfo[],
  current: WorkspaceInfo | undefined,
  projects: readonly ProjectInfo[],
  sessions: readonly TerminalSessionInfo[],
  visitWorkspace: (id: WorkspaceId) => void,
  selectSession: (id: TerminalSessionId) => void,
): PaletteCommand[] {
  return [
    ...order
      .filter(({ id }) => id !== current?.id)
      .map((task) => {
        const slot = slotOf(order, task.id);
        return {
          id: `workspace:${task.id}`,
          title: `Task: ${task.name}`,
          note: projects.find(({ id }) => id === task.projectId)?.name ?? 'No project',
          shortcut: slot && shortcutLabel(slotCommand(slot)),
          run: () => {
            visitWorkspace(task.id);
          },
        };
      }),
    ...sessions.map((session) => ({
      id: `terminal:${session.id}`,
      title: `Terminal: ${session.title}`,
      run: () => {
        selectSession(session.id);
      },
    })),
  ];
}

const firstCommands: readonly AppCommandId[] = ['request.next', 'workspace.new', 'terminal.new'];

export function orderedPaletteCommands(
  commands: Readonly<Record<AppCommandId, { title: string; offered: unknown }>>,
  run: (id: AppCommandId) => void,
  navigation: readonly PaletteCommand[],
): PaletteCommand[] {
  const available = (Object.keys(commands) as AppCommandId[])
    .filter((command) => commands[command].offered)
    .map((command) => ({
      id: command,
      title: commands[command].title,
      shortcut: shortcutLabel(command),
      keywords: command === 'agent.new' ? 'new agent' : undefined,
      run: () => {
        run(command);
      },
    }));
  return [
    ...firstCommands.flatMap((id) => available.filter((command) => command.id === id)),
    ...navigation,
    ...available.filter(({ id }) => !firstCommands.includes(id) && id !== 'terminal.close'),
    ...available.filter(({ id }) => id === 'terminal.close'),
  ];
}
