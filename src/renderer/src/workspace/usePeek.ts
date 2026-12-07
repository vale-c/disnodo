import { useEffect, useEffectEvent, useState } from 'react';
import type { TerminalSessionId, TerminalSessionInfo } from '@shared/terminal';
import { hasScreen } from '../terminal/session-state';
import { sameSelection } from './attending';
import type { Request } from './docket';
import { nextPeek, peekable } from './peek';
import type { Selection } from './selection';

interface Open {
  readonly sessionId: TerminalSessionId;
  /** Where the developer was. A peek lasts only while they stay there. */
  readonly selection: Selection | undefined;
  readonly activeId: TerminalSessionId | undefined;
  /** What held the keyboard before the peek took it. */
  readonly caret: HTMLElement | null;
}

interface PeekInput {
  readonly line: readonly Request[];
  readonly sessions: readonly TerminalSessionInfo[];
  readonly selection: Selection | undefined;
  readonly activeId: TerminalSessionId | undefined;
}

export interface Peek {
  /** A session of another place, shown beside the developer's own with the keyboard in it. */
  readonly session: TerminalSessionInfo | undefined;
  /** Whether `advance` would do anything. */
  readonly available: boolean;
  /** Shows the next request that has a terminal. With none left, closes the peek. */
  readonly advance: () => void;
  /**
   * `home` returns the keyboard to what held it before. Without it the keyboard is left to
   * whatever closed the peek, such as a click elsewhere.
   */
  readonly close: (home: boolean) => void;
}

/** Marks the frame and the terminal over it. A pointer anywhere else closes the peek. */
export const peekMark = 'data-peek';

export function usePeek({ line, sessions, selection, activeId }: PeekInput): Peek {
  const [open, setOpen] = useState<Open>();

  const stayed =
    open !== undefined &&
    open.activeId === activeId &&
    (selection === undefined
      ? open.selection === undefined
      : open.selection !== undefined && sameSelection(open.selection, selection));
  const session = stayed
    ? sessions.find(({ id }) => id === open.sessionId && id !== activeId)
    : undefined;
  const shown = session && hasScreen(session) ? session : undefined;
  // State is set while rendering, so no frame shows a peek whose place or session is gone.
  if (open && !shown) setOpen(undefined);

  const screens = new Set(sessions.filter(hasScreen).map(({ id }) => id));
  const candidates = peekable(line, screens, activeId);

  const close = (home: boolean) => {
    if (!open) return;
    // At once, so a dialog that opens in the same commit returns the keyboard to the right place.
    if (home && open.caret?.isConnected) open.caret.focus();
    setOpen(undefined);
  };

  const advance = () => {
    const next = nextPeek(candidates, shown?.id);
    if (next === undefined) {
      close(true);
      return;
    }
    const focused = document.activeElement;
    setOpen({
      sessionId: next,
      selection,
      activeId,
      caret:
        shown && open
          ? open.caret
          : focused instanceof HTMLElement && focused !== document.body
            ? focused
            : null,
    });
  };

  const onPointer = useEffectEvent((target: EventTarget | null) => {
    if (target instanceof Element && target.closest(`[${peekMark}], dialog`)) return;
    close(false);
  });
  const peeking = shown !== undefined;
  useEffect(() => {
    if (!peeking) return;
    const onPointerDown = (event: PointerEvent) => {
      onPointer(event.target);
    };
    window.addEventListener('pointerdown', onPointerDown, { capture: true });
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, { capture: true });
    };
  }, [peeking]);

  return { session: shown, available: peeking || candidates.length > 0, advance, close };
}
