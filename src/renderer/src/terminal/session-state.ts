import type { TerminalSessionInfo } from '@shared/terminal';
import type { GlyphState } from '../ui/Glyph';

export function sessionGlyph(session: TerminalSessionInfo): GlyphState {
  const { status } = session;
  if (status.kind === 'running') return 'live';
  return status.exitCode === 0 && status.signal === null ? 'success' : 'failure';
}

/** A short, factual status: "running", "exited", "exit 2" or "signal 9". */
export function sessionStatusText(session: TerminalSessionInfo): string {
  const { status } = session;
  if (status.kind === 'running') return 'running';
  if (status.signal !== null) return `signal ${status.signal}`;
  return status.exitCode === 0 ? 'exited' : `exit ${status.exitCode}`;
}
