import type { TerminalSessionInfo } from '@shared/terminal';
import type { WorkspaceInfo } from '@shared/workspace';
import { sessionGlyph } from '../terminal/session-state';
import type { GlyphState } from '../ui/Glyph';
import { serviceState } from './workspace-row';

export interface WorkspaceStatus {
  readonly glyph: GlyphState;
  /** A few words, or empty when nothing is happening. */
  readonly text: string;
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
  return serviceState(workspace.environment);
}
