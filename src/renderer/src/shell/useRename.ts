import { useRef, useState } from 'react';
import type { TerminalSessionId } from '@shared/terminal';
import type { WorkspaceId } from '@shared/workspace';
import { returnKeyboard } from './return-keyboard';

export type RenameTarget =
  | { readonly kind: 'workspace'; readonly id: WorkspaceId }
  | { readonly kind: 'session'; readonly id: TerminalSessionId };

export type RenameEnding = 'done' | 'focus-left';

export interface Renaming {
  readonly target: RenameTarget | undefined;
  readonly begin: (target: RenameTarget) => void;
  /** `of` lets a field that reports late be ignored once another edit has begun. */
  readonly end: (ending: RenameEnding, of?: RenameTarget) => void;
}

interface Editing {
  readonly target: RenameTarget;
  /** What held the keyboard before the field took it. */
  readonly from: Element | null;
  /** The edit replaces the row's button, so the keyboard goes back to the row's new one. */
  readonly row: Element | null;
}

const same = (a: RenameTarget, b: RenameTarget) => a.kind === b.kind && a.id === b.id;

/** Which name is being edited, one at a time. The keyboard goes back the moment the edit ends. */
export function useRename(onFocusLost: () => void): Renaming {
  const [editing, setEditing] = useState<Editing>();
  // The field reports its blur before the next render.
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
      // The row has a new button only after the next render.
      const waitsForRow = from !== null && !from.isConnected && row?.isConnected === true;
      if (ending === 'done' && !waitsForRow) {
        giveBack();
        return;
      }
      // A blur may have left the keyboard on nothing (a press on empty window): once settled, take it back.
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) giveBack();
      });
    },
  };
}
