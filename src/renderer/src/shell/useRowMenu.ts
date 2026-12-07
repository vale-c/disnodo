import { useState } from 'react';

interface Open {
  readonly row: string;
  /** What held the keyboard before the menu took it. */
  readonly caret: Element | null;
}

/**
 * How a menu ended. `focus-left`: the keyboard already went somewhere else, and stays there.
 * `pressed-outside`: by a press that lands on nothing else. `done`: by a key or by an item.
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

  const end = (ending: MenuEnding) => {
    if (!open) return;
    setOpen(undefined);
    if (ending === 'focus-left') return;
    const held = open.caret;
    const giveBack = () => {
      if (held instanceof HTMLElement && held !== document.body && held.checkVisibility()) {
        held.focus();
      } else {
        onFocusLost();
      }
    };
    giveBack();
    if (ending !== 'pressed-outside') return;
    // The press that ended the menu goes on to take the keyboard from whatever holds it.
    // Nothing else wanted it, so it goes back once the press is over.
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) giveBack();
    });
  };

  return {
    row: open?.row,
    opened: (row, caret) => {
      setOpen({ row, caret });
    },
    // A row that another row's menu has replaced reports its own closing late.
    closed: (row, ending) => {
      if (open?.row === row) end(ending);
    },
    dismiss: () => {
      end('done');
    },
  };
}
