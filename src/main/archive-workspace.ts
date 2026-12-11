import type { WebContents } from 'electron';
import type { TerminalHost } from '../core/terminal/terminal-host';
import type { WorkspaceManager } from '../core/workspace/manager';
import type { WorkspaceId } from '@shared/workspace';
import { confirmEnding } from './confirmation';
import type { TerminalBridge } from './terminal-bridge';

export async function archiveWorkspace(
  id: WorkspaceId,
  contents: WebContents,
  {
    manager,
    terminals,
    terminalBridge,
  }: { manager: WorkspaceManager; terminals: TerminalHost; terminalBridge: TerminalBridge },
): Promise<boolean> {
  const name = (await manager.workspaces()).find((workspace) => workspace.id === id)?.name ?? '';
  const sessions = terminals
    .list()
    .filter((session) => session.workspaceId === id)
    .flatMap((session) => terminals.get(session.id) ?? []);
  const terminalJobs = await Promise.all(sessions.map((session) => session.jobEndingOnArchive()));
  const jobs = terminalJobs.filter((job) => job !== undefined);
  const { phase } = manager.environmentState(id);
  if (phase === 'running') jobs.push('the dev server');
  if (phase === 'setting-up') jobs.push('task setup');
  if (jobs.length > 0 && !(await confirmEnding(contents, { kind: 'archive', name, jobs }))) {
    return false;
  }

  for (const session of terminals.list()) {
    if (session.workspaceId === id && terminals.get(session.id)) {
      void terminalBridge.endKeeping(session.id);
    }
  }
  await manager.archive(id);
  return true;
}
