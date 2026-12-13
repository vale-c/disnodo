import { Search } from 'lucide-react';
import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Kbd } from '../ui/Kbd';
import styles from './CommandPalette.module.css';
import { filterByQuery } from './palette-filter';

export interface PaletteCommand {
  readonly id: string;
  readonly title: string;
  readonly shortcut?: string | undefined;
  readonly note?: string | undefined;
  readonly keywords?: string | undefined;
  readonly keepOpen?: boolean;
  readonly run: () => void;
}

export interface PaletteWords {
  readonly label: string;
  readonly placeholder: string;
  readonly list: string;
  readonly empty: string;
  readonly accept?: string;
  readonly dismiss?: string;
}

const commandWords: PaletteWords = {
  label: 'Command palette',
  placeholder: 'Search tasks and commands…',
  list: 'Commands',
  empty: 'No matching tasks or commands',
};

interface CommandPaletteProps {
  readonly open: boolean;
  readonly commands: readonly PaletteCommand[];
  readonly onClose: () => void;
  readonly words?: PaletteWords | undefined;
  readonly onHighlight?: ((id: string | undefined) => void) | undefined;
  readonly busy?: boolean | undefined;
  readonly error?: string | undefined;
}

/** No open animation: it is used dozens of times a day. */
export function CommandPalette({
  open,
  commands,
  onClose,
  words = commandWords,
  onHighlight,
  busy,
  error,
}: CommandPaletteProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const close = () => {
    if (busy) return;
    // Restore native focus before an action opens another surface.
    dialogRef.current?.close();
    onClose();
  };

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (open && !dialog?.open) dialog?.showModal();
    else if (!open && dialog?.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-label={words.label}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      {open && (
        <PaletteResults
          key={words.label}
          {...{ commands, words, onHighlight, busy, error }}
          onClose={close}
        />
      )}
    </dialog>
  );
}

function PaletteResults({
  commands,
  words,
  onHighlight,
  busy,
  error,
  onClose,
}: Omit<CommandPaletteProps, 'open' | 'words'> & { readonly words: PaletteWords }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string>();
  const listId = useId();
  const matches = useMemo(
    () =>
      filterByQuery(
        commands,
        query,
        (command) => command.title,
        ({ note, keywords }) => [note, keywords].filter(Boolean).join(' '),
      ),
    [commands, query],
  );
  const selected = Math.max(
    0,
    matches.findIndex(({ id }) => id === selectedId),
  );
  const activeId = matches[selected]?.id;

  useLayoutEffect(() => {
    inputRef.current?.focus();
  }, []);
  const highlight = useEffectEvent((id: string | undefined) => {
    onHighlight?.(id);
  });
  useLayoutEffect(() => {
    highlight(activeId);
  }, [activeId]);
  useEffect(() => {
    if (activeId) {
      document.getElementById(optionId(listId, activeId))?.scrollIntoView({ block: 'nearest' });
    }
  }, [activeId, listId]);

  const run = (command: PaletteCommand) => {
    if (busy) return;
    if (!command.keepOpen) onClose();
    command.run();
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    const steps: Partial<Record<string, number>> = {
      ArrowDown: 1,
      ArrowUp: -1,
      PageDown: 8,
      PageUp: -8,
    };
    const step = steps[event.key];
    if (step !== undefined) {
      event.preventDefault();
      if (!busy)
        setSelectedId(matches[Math.max(0, Math.min(selected + step, matches.length - 1))]?.id);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const command = matches[selected];
      if (command && !event.repeat) run(command);
    }
  };

  return (
    <div className={styles.panel} aria-busy={busy}>
      <div className={styles.search}>
        <Search aria-hidden />
        <input
          ref={inputRef}
          className={styles.input}
          type="text"
          role="combobox"
          aria-label={words.placeholder}
          aria-expanded="true"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={activeId ? optionId(listId, activeId) : undefined}
          placeholder={words.placeholder}
          spellCheck={false}
          autoComplete="off"
          value={query}
          readOnly={busy}
          onChange={(event) => {
            setQuery(event.target.value);
            setSelectedId(undefined);
          }}
          onKeyDown={onKeyDown}
        />
      </div>
      <ul id={listId} className={styles.list} role="listbox" aria-label={words.list}>
        {matches.map((command) => (
          <li
            key={command.id}
            id={optionId(listId, command.id)}
            role="option"
            aria-selected={command.id === activeId}
            className={styles.option}
            onMouseDown={(event) => {
              // Clicks in the list leave typing and navigation in the search field.
              event.preventDefault();
            }}
            onPointerMove={(event) => {
              if (!busy && (event.movementX || event.movementY)) {
                setSelectedId(command.id);
              }
            }}
            onClick={() => {
              run(command);
            }}
          >
            <span className={styles.title} title={command.title}>
              {command.title}
            </span>
            {command.note && <span className={styles.note}>{command.note}</span>}
            {command.shortcut && <Kbd>{command.shortcut}</Kbd>}
          </li>
        ))}
      </ul>
      {matches.length === 0 && (
        <p className={styles.empty} role="status">
          {words.empty}
        </p>
      )}
      {error && (
        <p className={styles.empty} role="alert">
          {error}
        </p>
      )}
      <footer className={styles.footer}>
        <span>
          <Kbd>↑ ↓</Kbd> Move
        </span>
        <span>
          <Kbd>Enter</Kbd> {words.accept ?? 'Run'}
        </span>
        <span>
          <Kbd>Esc</Kbd> {words.dismiss ?? 'Close'}
        </span>
      </footer>
    </div>
  );
}

function optionId(listId: string, commandId: string): string {
  return `${listId}-${commandId}`;
}
