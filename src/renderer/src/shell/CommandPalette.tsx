import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Kbd } from '../ui/Kbd';
import styles from './CommandPalette.module.css';
import { filterByQuery } from './palette-filter';

export interface PaletteCommand {
  readonly id: string;
  readonly title: string;
  readonly shortcut?: string | undefined;
  /** A fact about it, said beside the title. */
  readonly note?: string | undefined;
  readonly run: () => void;
}

/** What the palette says of itself, for a list of something other than commands. */
export interface PaletteWords {
  readonly label: string;
  readonly placeholder: string;
  readonly list: string;
  readonly empty: string;
}

const commandWords: PaletteWords = {
  label: 'Command palette',
  placeholder: 'Type a command',
  list: 'Commands',
  empty: 'No matching commands',
};

interface CommandPaletteProps {
  readonly open: boolean;
  readonly commands: readonly PaletteCommand[];
  readonly onClose: () => void;
  readonly words?: PaletteWords;
}

/**
 * Every command, one keystroke away. A modal dialog, so focus is trapped and
 * Escape closes it natively; it opens without animation because it is used
 * dozens of times a day.
 */
export function CommandPalette({
  open,
  commands,
  onClose,
  words = commandWords,
}: CommandPaletteProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const listId = useId();
  const matches = useMemo(
    () => filterByQuery(commands, query, (command) => command.title),
    [commands, query],
  );
  const active = matches[Math.min(selected, matches.length - 1)];

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setQuery('');
      setSelected(0);
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
      // Closing hands focus back to where it was. If that element was hidden in this
      // same commit, focus would stay in the closed dialog until the next frame, and
      // Enter would still run a command.
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && dialog.contains(focused)) focused.blur();
    }
  }, [open]);

  useEffect(() => {
    if (!active) return;
    document.getElementById(optionId(listId, active.id))?.scrollIntoView({ block: 'nearest' });
  }, [active, listId]);

  const run = (command: PaletteCommand) => {
    // Closing first restores focus, so the command can then move it.
    dialogRef.current?.close();
    command.run();
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    const last = matches.length - 1;
    const moves: Partial<Record<string, number>> = {
      ArrowDown: Math.min(selected + 1, last),
      ArrowUp: Math.max(selected - 1, 0),
      PageDown: Math.min(selected + 8, last),
      PageUp: Math.max(selected - 8, 0),
    };
    const next = moves[event.key];
    if (next !== undefined) {
      event.preventDefault();
      setSelected(next);
    } else if (event.key === 'Enter' && active) {
      event.preventDefault();
      run(active);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-label={words.label}
      onClose={onClose}
      onClick={(event) => {
        // A click on the dialog element itself landed on the backdrop.
        if (event.target === event.currentTarget) dialogRef.current?.close();
      }}
    >
      <div className={styles.panel}>
        <input
          className={styles.input}
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={active ? optionId(listId, active.id) : undefined}
          placeholder={words.placeholder}
          spellCheck={false}
          autoComplete="off"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setSelected(0);
          }}
          onKeyDown={onKeyDown}
        />
        <ul id={listId} className={styles.list} role="listbox" aria-label={words.list}>
          {matches.map((command, index) => (
            <li
              key={command.id}
              id={optionId(listId, command.id)}
              role="option"
              aria-selected={command === active}
              className={styles.option}
              onPointerMove={() => {
                if (index !== selected) setSelected(index);
              }}
              onClick={() => {
                run(command);
              }}
            >
              <span className={styles.title}>{command.title}</span>
              {command.note && <span className={styles.note}>{command.note}</span>}
              {command.shortcut && <Kbd>{command.shortcut}</Kbd>}
            </li>
          ))}
        </ul>
        {matches.length === 0 && <p className={styles.empty}>{words.empty}</p>}
      </div>
    </dialog>
  );
}

function optionId(listId: string, commandId: string): string {
  return `${listId}-${commandId}`;
}
