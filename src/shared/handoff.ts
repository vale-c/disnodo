import type { TerminalSessionInfo } from './terminal';

export const handoffLimit = 16_000;

export interface HandoffSource extends TerminalSessionInfo {
  readonly agent: 'claude' | 'codex' | 'grok';
  readonly resumeId: string;
}

export function hasHandoffSource(
  session: TerminalSessionInfo | undefined,
): session is HandoffSource {
  return (
    (session?.agent === 'claude' || session?.agent === 'codex' || session?.agent === 'grok') &&
    session.resumeId !== undefined
  );
}
