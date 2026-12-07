import { ContextMenu } from '@base-ui/react/context-menu';
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import styles from './RowMenu.module.css';

/** One thing the user can do to an object, in the same words wherever it is offered. */
export interface RowAction<Id extends string = string> {
  readonly id: Id;
  readonly title: string;
  readonly run: () => void;
}

interface RowMenuProps {
  /** Names the menu, such as "Actions for fix-login". */
  readonly label: string;
  readonly actions: readonly RowAction[];
  readonly open: boolean;
  /** `caret` is what held the keyboard when the menu was asked for. */
  readonly onOpen: (caret: Element | null) => void;
  readonly onClose: (ending: 'done' | 'pressed-outside' | 'focus-left') => void;
  /** The row's own element. A right press on it, or the menu key inside it, opens the menu. */
  readonly row: ReactElement;
  readonly children: ReactNode;
}

/**
 * A row and the menu of what can be done to its object. The menu opens at the pointer on a
 * right press, and at the row on `Shift+F10` or the menu key.
 */
export function RowMenu(props: RowMenuProps) {
  const { label, actions, open, onOpen, onClose, row, children } = props;
  // The list as it was when the menu opened. A report from the background must not move an
  // item under the pointer.
  const [shown, setShown] = useState(actions);
  const caret = useRef<Element | null>(null);

  // A row that goes away takes its menu with it. The library reports no closing for it.
  const onGone = useEffectEvent(() => {
    if (open) onClose('focus-left');
  });
  useEffect(
    () => () => {
      onGone();
    },
    [],
  );

  return (
    <ContextMenu.Root
      open={open}
      onOpenChange={(next, details) => {
        if (next) {
          setShown(actions);
          onOpen(caret.current);
        } else {
          onClose(
            details.reason === 'focus-out'
              ? 'focus-left'
              : details.reason === 'outside-press'
                ? 'pressed-outside'
                : 'done',
          );
        }
      }}
    >
      <ContextMenu.Trigger
        render={row}
        // A right press must not take the keyboard: the menu gives it back to where it was.
        onMouseDown={(event) => {
          if (event.button === 2) event.preventDefault();
        }}
        onContextMenuCapture={() => {
          caret.current = document.activeElement;
        }}
      >
        {children}
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Positioner className={styles.positioner}>
          <ContextMenu.Popup className={styles.popup} aria-label={label} finalFocus={false}>
            {shown.map((action) => (
              <ContextMenu.Item key={action.id} className={styles.item} onClick={action.run}>
                {action.title}
              </ContextMenu.Item>
            ))}
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}
