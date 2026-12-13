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

export interface RowAction<Id extends string = string> {
  readonly id: Id;
  readonly title: string;
  readonly run: () => void;
}

interface RowMenuProps {
  readonly label: string;
  readonly actions: readonly RowAction[];
  readonly open: boolean;
  readonly onOpen: (caret: Element | null) => void;
  readonly onClose: (ending: 'done' | 'pressed-outside' | 'focus-left') => void;
  readonly row: ReactElement;
  readonly children: ReactNode;
}

export function RowMenu(props: RowMenuProps) {
  const { label, actions, open, onOpen, onClose, row, children } = props;
  // Frozen while open, so a background update cannot move an item under the pointer.
  const [shown, setShown] = useState(actions);
  const caret = useRef<Element | null>(null);

  // The library reports no closing for a removed row.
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
        // A right press must not take the keyboard from where the menu will return it.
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
            {shown.filter((action) => !endsWork(action)).map(renderAction)}
            {shown.some(endsWork) && shown.some((action) => !endsWork(action)) && (
              <ContextMenu.Separator className={styles.separator} />
            )}
            {shown.filter(endsWork).map(renderAction)}
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

function endsWork({ id }: RowAction): boolean {
  return id === 'archive' || id === 'forget' || id === 'delete' || id === 'close';
}

function renderAction(action: RowAction) {
  return (
    <ContextMenu.Item key={action.id} className={styles.item} onClick={action.run}>
      {action.title}
    </ContextMenu.Item>
  );
}
