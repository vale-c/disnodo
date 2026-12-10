import { useRef, useState } from 'react';
import { returnKeyboard } from './return-keyboard';

interface Open {
  readonly row: string;
  /** What held the keyboard before the menu took it. */
  readonly caret: Element | null;
}

export type MenuEnding = 'done' | 'pressed-outside' | 'focus-left';

export interface RowMenus {
  readonly row: string | undefined;
  readonly opened: (row: string, caret: Element | null) => void;
  readonly closed: (row: string, ending: MenuEnding) => void;
  readonly dismiss: () => void;
}

/** Which sidebar row has its menu open, one at a time. The keyboard goes back the moment it ends. */
export function useRowMenu(onFocusLost: () => void): RowMenus {
  const [open, setOpen] = useState<Open>();
  // Two rows can report before the next render.
  const latest = useRef<Open | undefined>(undefined);
  const set = (next: Open | undefined) => {
    latest.current = next;
    setOpen(next);
  };

  const end = (ending: MenuEnding) => {
    const ended = latest.current;
    if (!ended) return;
    set(undefined);
    const giveBack = () => {
      returnKeyboard(ended.caret, onFocusLost);
    };
    if (ending !== 'focus-left') giveBack();
    if (ending === 'done') return;
    // The press goes on to take the keyboard, and it may have gone nowhere: once settled, take it back.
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
