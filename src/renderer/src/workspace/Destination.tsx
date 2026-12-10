import { Popover } from '@base-ui/react/popover';
import { ChevronDown, GitBranch, GitBranchPlus, PanelsTopLeft, Plus } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { BranchInfo, WorkspaceId, WorkspaceInfo } from '@shared/workspace';
import { ago, localName, pickerRows, type Destination, type Row } from './destination';
import styles from './Destination.module.css';

interface DestinationPickerProps {
  readonly destination: Destination;
  readonly onDestination: (destination: Destination) => void;
  /** The workspace's own name; the Name field is left out without it. */
  readonly name?: { readonly value: string; readonly onChange: (name: string) => void } | undefined;
  /** The branch Disnodo would make up, previewed while none is typed. */
  readonly madeUp: string;
  /** What the project's checkout is on. */
  readonly base: string;
  readonly branches: readonly BranchInfo[] | 'reading';
  readonly workspaces: readonly WorkspaceInfo[];
  /** Set when several agents each start a branch of their own. */
  readonly attemptBranches: readonly string[] | undefined;
  readonly attempts: number;
  readonly disabled: boolean;
  readonly onOpen: () => void;
  readonly onGoTo: (id: WorkspaceId) => void;
  /** Where the keyboard goes after a choice. */
  readonly prompt: RefObject<HTMLElement | null>;
}

type Leave = 'trigger' | 'prompt' | 'away';

export function DestinationPicker(props: DestinationPickerProps) {
  const { destination, onDestination, name, branches, workspaces, attempts, disabled } = props;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const leave = useRef<Leave>('trigger');
  const branchField = useRef<HTMLInputElement>(null);
  const listId = useId();
  const many = attempts > 1;

  const rows = useMemo<Row[]>(
    () =>
      branches === 'reading'
        ? [{ kind: 'create', branch: query.trim() || undefined }]
        : pickerRows(query, branches, workspaces),
    [branches, query, workspaces],
  );
  const activeIndex = Math.min(selected, rows.length - 1);
  const active = rows[activeIndex];
  const from = destination.kind === 'new' ? destination.from : undefined;

  useEffect(() => {
    document
      .getElementById(`${listId}-${String(activeIndex)}`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, listId]);

  const close = (to: Leave) => {
    leave.current = to;
    setOpen(false);
  };

  const choose = (row: Row, branchFrom = false) => {
    switch (row.kind) {
      case 'create':
        onDestination({ kind: 'new', branch: row.branch, from });
        close('prompt');
        return;
      case 'workspace':
        close('away');
        props.onGoTo(row.workspace.id);
        return;
      case 'branch': {
        const { branch } = row;
        // A branch checked out elsewhere can still be branched from.
        if (branchFrom || many || row.blocked) {
          const kept = destination.kind === 'new' ? destination.branch : undefined;
          onDestination({ kind: 'new', branch: kept, from: branch.name });
        } else if (branch.remote !== null) {
          onDestination({ kind: 'new', branch: localName(branch), from: branch.name });
        } else {
          onDestination({ kind: 'existing', branch: branch.name });
        }
        close('prompt');
      }
    }
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    const last = rows.length - 1;
    const moves: Partial<Record<string, number>> = {
      ArrowDown: Math.min(activeIndex + 1, last),
      ArrowUp: Math.max(activeIndex - 1, 0),
      PageDown: Math.min(activeIndex + 8, last),
      PageUp: Math.max(activeIndex - 8, 0),
    };
    const next = moves[event.key];
    if (next !== undefined) {
      event.preventDefault();
      setSelected(next);
    } else if (event.key === 'Enter' && !event.nativeEvent.isComposing && active) {
      event.preventDefault();
      choose(active, event.shiftKey);
    }
  };

  return (
    <Popover.Root
      open={open}
      modal="trap-focus"
      onOpenChange={(next) => {
        if (next) {
          leave.current = 'trigger';
          setQuery(destination.kind === 'new' ? (destination.branch ?? '') : '');
          setSelected(0);
          props.onOpen();
        }
        setOpen(next);
      }}
    >
      <Popover.Trigger
        className={styles.trigger}
        disabled={disabled}
        data-changed={destination.kind === 'existing' || undefined}
        aria-label={`Where it starts: ${summaryText(props)}`}
      >
        <Summary {...props} />
        <ChevronDown className={styles.chevron} aria-hidden />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={6} align="start" className={styles.positioner}>
          <Popover.Popup
            className={styles.popup}
            aria-label="Where it starts"
            initialFocus={branchField}
            finalFocus={() =>
              leave.current === 'away'
                ? false
                : leave.current === 'prompt'
                  ? (props.prompt.current ?? true)
                  : true
            }
          >
            {name && (
              <label className={styles.field}>
                <span className={styles.label}>Name</span>
                <input
                  className={styles.input}
                  value={name.value}
                  placeholder="From the task"
                  spellCheck={false}
                  autoComplete="off"
                  onChange={(event) => {
                    name.onChange(event.target.value);
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
                    event.preventDefault();
                    close('prompt');
                  }}
                />
              </label>
            )}
            <label className={styles.field}>
              <span className={styles.label}>Branch</span>
              <input
                ref={branchField}
                className={styles.input}
                data-mono
                type="text"
                role="combobox"
                aria-expanded="true"
                aria-controls={listId}
                aria-autocomplete="list"
                aria-activedescendant={active ? `${listId}-${String(activeIndex)}` : undefined}
                placeholder="Search, or name a new branch"
                spellCheck={false}
                autoComplete="off"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setSelected(0);
                }}
                onKeyDown={onKeyDown}
              />
            </label>
            <ul id={listId} className={styles.list} role="listbox" aria-label="Branches">
              {rows.map((row, index) => {
                const heading =
                  row.kind !== 'create' && rows[index - 1]?.kind !== row.kind
                    ? row.kind === 'workspace'
                      ? 'Workspaces'
                      : 'Branches'
                    : undefined;
                return [
                  heading && (
                    <li key={`${heading}-heading`} role="presentation" className={styles.heading}>
                      {heading}
                    </li>
                  ),
                  <li
                    key={rowKey(row)}
                    id={`${listId}-${String(index)}`}
                    role="option"
                    aria-selected={index === activeIndex}
                    className={styles.row}
                    onPointerMove={() => {
                      if (index !== activeIndex) setSelected(index);
                    }}
                    onClick={() => {
                      choose(row);
                    }}
                  >
                    <RowContent
                      row={row}
                      active={index === activeIndex}
                      many={many}
                      madeUp={props.madeUp}
                      attemptBranches={props.attemptBranches}
                      from={from ?? props.base}
                      onBranchFrom={() => {
                        choose(row, true);
                      }}
                      onCheckOut={() => {
                        choose(row);
                      }}
                    />
                  </li>,
                ];
              })}
              {branches === 'reading' && (
                <li role="presentation" className={styles.heading}>
                  Reading the branches…
                </li>
              )}
            </ul>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

const rowKey = (row: Row) =>
  row.kind === 'create'
    ? 'create'
    : row.kind === 'workspace'
      ? `w-${row.workspace.id}`
      : `b-${row.branch.name}`;

function RowContent({
  row,
  active,
  many,
  madeUp,
  attemptBranches,
  from,
  onBranchFrom,
  onCheckOut,
}: {
  readonly row: Row;
  readonly active: boolean;
  readonly many: boolean;
  readonly madeUp: string;
  readonly attemptBranches: readonly string[] | undefined;
  readonly from: string;
  readonly onBranchFrom: () => void;
  readonly onCheckOut: () => void;
}) {
  switch (row.kind) {
    case 'create': {
      const named = attemptBranches?.join(', ') ?? row.branch;
      return (
        <>
          <Plus aria-hidden />
          <span className={styles.main}>
            {many ? 'New branches' : 'New branch'}{' '}
            {named ? (
              <span className={styles.mono}>{named}</span>
            ) : (
              <span className={styles.faint}>
                {many ? (
                  'one per agent'
                ) : madeUp ? (
                  <span className={styles.mono}>{madeUp}</span>
                ) : (
                  'named from the task'
                )}
              </span>
            )}
          </span>
          <span className={styles.aside}>from {from}</span>
        </>
      );
    }
    case 'workspace':
      return (
        <>
          <PanelsTopLeft aria-hidden />
          <span className={styles.main}>
            {row.workspace.name}{' '}
            <span className={`${styles.mono} ${styles.faint}`}>{row.workspace.branch}</span>
          </span>
          <span className={styles.aside}>
            {row.workspace.archived ? 'Archived · go to' : 'Go to'}
          </span>
        </>
      );
    case 'branch': {
      const { branch, blocked } = row;
      return (
        <>
          <GitBranch aria-hidden />
          <span className={styles.main}>
            <span className={styles.mono}>{branch.name}</span>
            {branch.remote !== null && <span className={styles.badge}>remote</span>}
          </span>
          {active ? (
            <span className={styles.actions}>
              {blocked && <span className={styles.aside}>{blocked}</span>}
              {!many && !blocked && (
                <RowAction keys="↵" onPress={onCheckOut}>
                  Check out
                </RowAction>
              )}
              <RowAction keys={many || blocked ? '↵' : '⇧↵'} onPress={onBranchFrom}>
                New branch from it
              </RowAction>
            </span>
          ) : (
            <span className={styles.aside}>{blocked ?? ago(branch.date)}</span>
          )}
        </>
      );
    }
  }
}

/** Out of the tab order: the keys shown do the same from the search field. */
function RowAction({
  keys,
  onPress,
  children,
}: {
  readonly keys: string;
  readonly onPress: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      tabIndex={-1}
      className={styles.action}
      onPointerDown={(event) => {
        // Keeps the keyboard in the search field.
        event.preventDefault();
      }}
      onClick={(event) => {
        event.stopPropagation();
        onPress();
      }}
    >
      {children} <kbd>{keys}</kbd>
    </button>
  );
}

function Summary(props: DestinationPickerProps): ReactNode {
  const { destination, name, base, attemptBranches } = props;
  const label = name?.value.trim();
  const prefix = label ? (
    <>
      <span className={styles.name}>{label}</span>
      <span className={styles.dot}>·</span>
    </>
  ) : null;
  if (destination.kind === 'existing') {
    return (
      <>
        <GitBranch aria-hidden />
        {prefix}
        Check out <span className={styles.mono}>{destination.branch}</span>
      </>
    );
  }
  const named = attemptBranches?.join(', ') ?? destination.branch;
  const plural = attemptBranches !== undefined && attemptBranches.length > 1;
  return (
    <>
      <GitBranchPlus aria-hidden />
      {prefix}
      {label ? (plural ? 'new branches' : 'new branch') : plural ? 'New branches' : 'New branch'}
      {named && (
        <>
          {' '}
          <span className={styles.mono}>{named}</span>
        </>
      )}{' '}
      from {destination.from ?? base}
    </>
  );
}

function summaryText({ destination, name, base, attemptBranches }: DestinationPickerProps) {
  const label = name?.value.trim();
  const what =
    destination.kind === 'existing'
      ? `check out ${destination.branch}`
      : `new branch ${attemptBranches?.join(', ') ?? destination.branch ?? ''} from ${destination.from ?? base}`.replace(
          /\s+/g,
          ' ',
        );
  return label ? `${label}, ${what}` : what;
}
