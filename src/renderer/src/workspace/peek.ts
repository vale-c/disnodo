import type { TerminalSessionId } from '@shared/terminal';
import type { Request } from './docket';

/**
 * The sessions a peek can show, in the docket's order. Each has a live terminal and is not the
 * session in front. A request with no terminal, such as a failed service, has nothing to show.
 */
export function peekable(
  line: readonly Request[],
  screens: ReadonlySet<TerminalSessionId>,
  front: TerminalSessionId | undefined,
): readonly TerminalSessionId[] {
  const found = new Set<TerminalSessionId>();
  for (const { sessionId } of line) {
    if (sessionId !== undefined && sessionId !== front && screens.has(sessionId)) {
      found.add(sessionId);
    }
  }
  return [...found];
}

/** The session the peek shows next. Undefined when none is left, which closes it. */
export function nextPeek(
  candidates: readonly TerminalSessionId[],
  shown: TerminalSessionId | undefined,
): TerminalSessionId | undefined {
  const index = shown === undefined ? -1 : candidates.indexOf(shown);
  // A session that left the line was answered, so the head of the line is next.
  return candidates[index + 1];
}
