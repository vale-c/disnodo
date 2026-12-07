import {
  needKinds,
  sessionActivity,
  sessionNeeds,
  sortNeeds,
  type Activity,
  type NeedLevel,
} from '@shared/attention';
import type { TerminalSessionInfo } from '@shared/terminal';
import type { GlyphState } from '../ui/Glyph';

export interface SessionLine {
  readonly glyph: GlyphState;
  readonly text: string;
}

/** "14:32": local time, 24 hours. */
export function clockTime(epochMs: number): string {
  const time = new Date(epochMs);
  return `${String(time.getHours()).padStart(2, '0')}:${String(time.getMinutes()).padStart(2, '0')}`;
}

/** The mark of a need, by its level. Each is a diamond, and each a different one. */
export const needGlyphs: Record<NeedLevel, GlyphState> = {
  blocked: 'attention',
  ready: 'need-ready',
  claim: 'need-claim',
};

/** What a program is doing, in a few words. Empty when it waits on the user or does nothing. */
export function activityText(activity: Activity): string {
  switch (activity.kind) {
    case 'quiet':
      return `no output since ${clockTime(activity.since)}`;
    case 'working':
      return activity.progress === undefined ? 'working' : `working ${activity.progress}%`;
    case 'waiting':
    case 'none':
      return '';
  }
}

/**
 * A short, factual line: how the process ended ("exit 2", "signal 9"),
 * otherwise the need that presses most, in the word the workspace row prints
 * for it ("approve", "result", "claim"), otherwise what the program does
 * ("working 40%", "no output since 14:32"), otherwise "running". A finished
 * turn is not finished work, so its word is "result" and never "done".
 */
export function sessionLine(session: TerminalSessionInfo): SessionLine {
  const { status } = session;
  if (status.kind === 'exited') {
    if (status.signal !== null) return { glyph: 'failure', text: `signal ${status.signal}` };
    return status.exitCode === 0
      ? { glyph: 'success', text: 'exited' }
      : { glyph: 'failure', text: `exit ${status.exitCode}` };
  }
  const [need] = sortNeeds(sessionNeeds(session));
  if (need) {
    const { level, word } = needKinds[need.kind];
    return { glyph: needGlyphs[level], text: word };
  }
  const activity = sessionActivity(session);
  switch (activity.kind) {
    case 'quiet':
      return { glyph: 'quiet', text: activityText(activity) };
    case 'working':
      return { glyph: 'active', text: activityText(activity) };
    // An agent that waits always has a blocked need, which spoke above.
    case 'waiting':
    case 'none':
      return { glyph: 'live', text: 'running' };
  }
}
