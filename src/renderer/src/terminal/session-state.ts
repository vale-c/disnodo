import type { ProgramRecord, TerminalSessionInfo } from '@shared/terminal';
import type { GlyphState } from '../ui/Glyph';

/** How much each reported state needs the user; the most urgent record speaks for the session. */
const urgency: Record<ProgramRecord['state'], number> = {
  idle: 0,
  working: 1,
  done: 2,
  error: 3,
  blocked: 4,
};

function mostUrgent(programs: readonly ProgramRecord[]): ProgramRecord | undefined {
  let found: ProgramRecord | undefined;
  for (const record of programs) {
    if (!found || urgency[record.state] > urgency[found.state]) found = record;
  }
  return found;
}

export function sessionGlyph(session: TerminalSessionInfo): GlyphState {
  const { status } = session;
  if (status.kind === 'exited') {
    return status.exitCode === 0 && status.signal === null ? 'success' : 'failure';
  }
  switch (mostUrgent(session.programs)?.state) {
    case 'blocked':
      return 'attention';
    case 'working':
      return 'active';
    case 'done':
    case 'error':
      return 'idle';
    default:
      return 'live';
  }
}

/**
 * A short, factual status: how the process ended ("exit 2", "signal 9"),
 * otherwise what a program in it last reported ("needs approval", "working
 * 40%", "turn ended"), otherwise "running". A finished turn is not finished
 * work, and a report is the program's claim, so the wording stays literal.
 */
export function sessionStatusText(session: TerminalSessionInfo): string {
  const { status } = session;
  if (status.kind === 'exited') {
    if (status.signal !== null) return `signal ${status.signal}`;
    return status.exitCode === 0 ? 'exited' : `exit ${status.exitCode}`;
  }
  const record = mostUrgent(session.programs);
  switch (record?.state) {
    case 'blocked':
      return blockedText[record.kind ?? 'unspecified'];
    case 'working':
      return record.progress === undefined ? 'working' : `working ${record.progress}%`;
    case 'done':
      return 'turn ended';
    case 'error':
      return 'stopped';
    default:
      return 'running';
  }
}

const blockedText = {
  permission: 'needs approval',
  question: 'has a question',
  auth: 'needs sign-in',
  unspecified: 'needs input',
} as const;
