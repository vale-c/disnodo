import { useRef, useState } from 'react';

interface Open {
  readonly row: string;
  /** What held the keyboard before the menu took it. */
  readonly caret: Element | null;
}

/**
 * How a menu ended. `done`: by a key, an item or a command. `pressed-outside`: by a press that
 * lands on nothing else. `focus-left`: the keyboard went somewhere else, or the row went away.
 */
export type MenuEnding = 'done' | 'pressed-outside' | 'focus-left';

export interface RowMenus {
  /** The row whose menu is open. */
  readonly row: string | undefined;
  readonly opened: (row: string, caret: Element | null) => void;
  readonly closed: (row: string, ending: MenuEnding) => void;
  /** Closes the open menu, whichever row it belongs to, and returns the keyboard. */
  readonly dismiss: () => void;
}

/**
 * Which sidebar row has its menu open. One menu at a time, and the keyboard goes back where it
 * was the moment the menu ends, so a dialog that opens in the same commit returns it there too.
 */
export function useRowMenu(onFocusLost: () => void): RowMenus {
  const [open, setOpen] = useState<Open>();
  // What the handlers act on. Two rows can report before the next render.
  const latest = useRef<Open | undefined>(undefined);
  const set = (next: Open | undefined) => {
    latest.current = next;
    setOpen(next);
  };

  const end = (ending: MenuEnding) => {
    const ended = latest.current;
    if (!ended) return;
    set(undefined);
    const held = ended.caret;
    const giveBack = () => {
      if (held instanceof HTMLElement && held !== document.body && held.checkVisibility()) {
        held.focus();
      } else {
        onFocusLost();
      }
    };
    if (ending !== 'focus-left') giveBack();
    if (ending === 'done') return;
    // The press that ended the menu goes on to take the keyboard from whatever holds it, and
    // a keyboard that left the menu may have gone nowhere. Once that has settled, a keyboard
    // that nothing holds goes back.
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) giveBack();
    });
  };

  return {
    row: open?.row,
    opened: (row, caret) => {
      set({ row, caret });
    },
    // A row that another row's menu has replaced reports its own closing late.
    closed: (row, ending) => {
      if (latest.current?.row === row) end(ending);
    },
    dismiss: () => {
      end('done');
    },
  };
}
