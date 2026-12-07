import { useRef, useState } from 'react';
import type { TerminalSessionId } from '@shared/terminal';
import type { WorkspaceId } from '@shared/workspace';
import { returnKeyboard } from './return-keyboard';

export type RenameTarget =
  | { readonly kind: 'workspace'; readonly id: WorkspaceId }
  | { readonly kind: 'session'; readonly id: TerminalSessionId };

/**
 * How an edit of a name ended. `done`: by `Enter`, `Esc` or a command. `focus-left`: the
 * keyboard went somewhere else, or the row went away.
 */
export type RenameEnding = 'done' | 'focus-left';

export interface Renaming {
  /** The object whose name is being edited where it is read. */
  readonly target: RenameTarget | undefined;
  /** Starts the edit. Whatever holds the keyboard now gets it back when the edit ends. */
  readonly begin: (target: RenameTarget) => void;
  /**
   * Ends the edit. The name changes only if the new one was sent first. A field names the
   * edit it belonged to, so one that reports late cannot end the next edit.
   */
  readonly end: (ending: RenameEnding, of?: RenameTarget) => void;
}

interface Editing {
  readonly target: RenameTarget;
  /** What held the keyboard before the field took it. */
  readonly from: Element | null;
  /**
   * The row `from` was in. The edit replaces the row's own button, so a keyboard that was
   * on it goes back to the button the row has afterwards.
   */
  readonly row: Element | null;
}

const same = (a: RenameTarget, b: RenameTarget) => a.kind === b.kind && a.id === b.id;

/**
 * Which name is being edited. One at a time, and the keyboard goes back where it was the
 * moment the edit ends, so keys typed straight after `Enter` or `Esc` reach what was there.
 */
export function useRename(onFocusLost: () => void): Renaming {
  const [editing, setEditing] = useState<Editing>();
  // What the handlers act on. The field reports its blur before the next render.
  const latest = useRef<Editing | undefined>(undefined);
  const set = (next: Editing | undefined) => {
    latest.current = next;
    setEditing(next);
  };

  return {
    target: editing?.target,
    begin: (target) => {
      const from = document.activeElement;
      set({ target, from, row: from?.closest('[data-row]') ?? null });
    },
    end: (ending, of) => {
      const ended = latest.current;
      if (!ended || (of && !same(of, ended.target))) return;
      set(undefined);
      const { from, row } = ended;
      const giveBack = () => {
        returnKeyboard(from, () => {
          const button = row?.isConnected ? row.querySelector('button') : null;
          if (button) button.focus();
          else onFocusLost();
        });
      };
      // The edit replaced the button that held the keyboard, and its row has a new one only
      // after the next render.
      const waitsForRow = from !== null && !from.isConnected && row?.isConnected === true;
      if (ending === 'done' && !waitsForRow) {
        giveBack();
        return;
      }
      // After a blur the keyboard may have left for nothing, as after a press on an empty
      // part of the window. Once that has settled, a keyboard that nothing holds goes back.
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) giveBack();
      });
    },
  };
}
