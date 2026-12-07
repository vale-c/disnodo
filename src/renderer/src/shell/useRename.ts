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
  readonly begin: (target: RenameTarget) => void;
  /** The field reports what held the keyboard before it took it. */
  readonly took: (from: Element | null) => void;
  /** Ends the edit. The name changes only if the new one was sent first. */
  readonly end: (ending: RenameEnding) => void;
}

interface Editing {
  readonly target: RenameTarget;
  /** What held the keyboard before the field took it. */
  from: Element | null;
}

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
      set({ target, from: null });
    },
    took: (from) => {
      if (latest.current) latest.current.from = from;
    },
    end: (ending) => {
      const ended = latest.current;
      if (!ended) return;
      set(undefined);
      const giveBack = () => {
        returnKeyboard(ended.from, onFocusLost);
      };
      if (ending === 'done') {
        giveBack();
        return;
      }
      // The keyboard may have left for nothing, as after a press on an empty part of the
      // window. Once that has settled, a keyboard that nothing holds goes back.
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) giveBack();
      });
    },
  };
}
