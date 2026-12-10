import {
  needKinds,
  sessionActivity,
  sessionNeeds,
  sortNeeds,
  type Activity,
  type NeedLevel,
} from '@shared/attention';
import type { TerminalSessionId, TerminalSessionInfo } from '@shared/terminal';
import type { GlyphState } from '../ui/Glyph';
import { clearsOnView } from '../workspace/seen';

export interface SessionLine {
  readonly glyph: GlyphState;
  readonly text: string;
}

/** A past session was kept without its screen. */
export function hasScreen(session: TerminalSessionInfo): boolean {
  return session.status.kind !== 'past';
}

/** Past sessions are listed first, so closing a terminal lands on another terminal while there is one. */
export function sessionToShow(
  sessions: readonly TerminalSessionInfo[],
  lastShown: TerminalSessionId | undefined,
): TerminalSessionInfo | undefined {
  return (
    sessions.find((session) => session.id === lastShown) ?? sessions.find(hasScreen) ?? sessions[0]
  );
}

export const needGlyphs: Record<NeedLevel, GlyphState> = {
  blocked: 'attention',
  ready: 'need-ready',
};

export function activityText(activity: Activity): string {
  switch (activity.kind) {
    case 'working':
      return activity.progress === undefined ? 'working' : `working ${activity.progress}%`;
    case 'waiting':
    case 'none':
      return '';
  }
}

export function sessionLine(
  session: TerminalSessionInfo,
  seen: ReadonlySet<string> = new Set(),
): SessionLine {
  const { status } = session;
  if (status.kind === 'exited') {
    if (status.signal !== null) return { glyph: 'failure', text: `signal ${status.signal}` };
    return status.exitCode === 0
      ? { glyph: 'success', text: 'exited' }
      : { glyph: 'failure', text: `exit ${status.exitCode}` };
  }
  const [need] = sortNeeds(
    sessionNeeds(session).filter((need) => !(clearsOnView(need) && seen.has(need.key))),
  );
  if (need) {
    const { level, word } = needKinds[need.kind];
    return { glyph: needGlyphs[level], text: word };
  }
  // Never "running": a past session is not.
  if (status.kind === 'past') return { glyph: 'idle', text: 'from an earlier run' };
  const activity = sessionActivity(session);
  switch (activity.kind) {
    case 'working':
      return { glyph: 'active', text: activityText(activity) };
    case 'waiting':
    case 'none':
      return { glyph: 'live', text: 'running' };
  }
}
