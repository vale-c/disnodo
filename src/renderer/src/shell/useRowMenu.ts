import { useState } from 'react';

interface Open {
  readonly row: string;
  /** What held the keyboard before the menu took it. */
  readonly caret: Element | null;
}

export interface RowMenus {
  /** The row whose menu is open. */
  readonly row: string | undefined;
  readonly opened: (row: string, caret: Element | null) => void;
  /** `home` returns the keyboard to what held it before the menu. */
  readonly closed: (row: string, home: boolean) => void;
  /** Closes the open menu, whichever row it belongs to, and returns the keyboard. */
  readonly dismiss: () => void;
}

/**
 * Which sidebar row has its menu open. One menu at a time, and the keyboard goes back where it
 * was the moment the menu ends, so a dialog that opens in the same commit returns it there too.
 */
export function useRowMenu(onFocusLost: () => void): RowMenus {
  const [open, setOpen] = useState<Open>();

  const end = (home: boolean) => {
    if (!open) return;
    setOpen(undefined);
    if (!home) return;
    const held = open.caret;
    const giveBack = () => {
      if (held instanceof HTMLElement && held !== document.body && held.checkVisibility()) {
        held.focus();
      } else {
        onFocusLost();
      }
    };
    giveBack();
    // A press outside the menu ends it, and the same press then takes the keyboard from
    // whatever holds it. Nothing else wanted it, so it goes back once the press is over.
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
    closed: (row, home) => {
      if (open?.row === row) end(home);
    },
    dismiss: () => {
      end(true);
    },
  };
}
