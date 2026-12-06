import type { TerminalSessionInfo } from '@shared/terminal';
import type { ProcessExit, WorkspaceInfo } from '@shared/workspace';
import { sessionGlyph } from '../terminal/session-state';
import type { GlyphState } from '../ui/Glyph';

export interface WorkspaceStatus {
  readonly glyph: GlyphState;
  /** A few words, or empty when nothing is happening. */
  readonly text: string;
}

/** "exit 1" or "signal SIGKILL". */
export function exitText(exit: ProcessExit): string {
  return exit.signal === null ? `exit ${exit.code ?? '?'}` : `signal ${exit.signal}`;
}

export function exitedCleanly(exit: ProcessExit): boolean {
  return exit.code === 0 && exit.signal === null;
}

/**
 * How a workspace reads in the sidebar. An agent waiting for the user speaks
 * first, because it needs judgment; otherwise the environment does.
 */
export function workspaceStatus(
  workspace: WorkspaceInfo,
  sessions: readonly TerminalSessionInfo[],
): WorkspaceStatus {
  if (workspace.archived) return { glyph: 'idle', text: '' };
  if (workspace.checkout.kind === 'missing') return { glyph: 'unknown', text: 'missing' };
  if (workspace.checkout.kind === 'incomplete') return { glyph: 'unknown', text: 'interrupted' };
  if (workspace.checkout.kind === 'unknown') return { glyph: 'unknown', text: '' };
  if (sessions.some((session) => sessionGlyph(session) === 'attention')) {
    return { glyph: 'attention', text: 'needs input' };
  }
  const environment = workspace.environment;
  switch (environment.phase) {
    case 'idle':
      return { glyph: 'idle', text: '' };
    case 'setting-up':
      return { glyph: 'active', text: 'setting up' };
    case 'setup-failed':
      return { glyph: 'failure', text: 'setup failed' };
    case 'running':
      return environment.page
        ? { glyph: 'live', text: 'running' }
        : { glyph: 'active', text: 'starting' };
    case 'stopping':
      return { glyph: 'active', text: 'stopping' };
    case 'exited':
      return exitedCleanly(environment.exit)
        ? { glyph: 'idle', text: 'exited' }
        : { glyph: 'failure', text: exitText(environment.exit) };
    case 'port-conflict':
      return { glyph: 'failure', text: 'ports in use' };
    case 'ports-still-bound':
      return { glyph: 'attention', text: 'ports held' };
  }
}
