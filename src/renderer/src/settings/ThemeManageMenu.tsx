import { Menu } from '@base-ui/react/menu';
import { Bot, ChevronDown, FileUp, Plus } from 'lucide-react';
import type { Ref } from 'react';
import { themePrompt } from '@shared/theme-prompt';
import { Button } from '../ui/Button';
import menuStyles from '../ui/RowMenu.module.css';
import styles from './ThemePicker.module.css';

export function ThemeManageMenu({
  ref,
  disabled,
  full,
  onEdit,
  onAskAgent,
}: {
  readonly ref: Ref<HTMLButtonElement>;
  readonly disabled: boolean;
  readonly full: boolean;
  readonly onEdit: (mode: 'import' | 'create') => void;
  readonly onAskAgent?: ((prompt: string) => void) | undefined;
}) {
  return (
    <Menu.Root>
      <Menu.Trigger
        ref={ref}
        disabled={disabled}
        render={
          <Button variant="quiet">
            Manage <ChevronDown aria-hidden />
          </Button>
        }
      />
      <Menu.Portal>
        <Menu.Positioner className={menuStyles.positioner} align="end" sideOffset={4}>
          <Menu.Popup className={`${menuStyles.popup} ${styles.manageMenu}`}>
            <Menu.Item
              className={menuStyles.item}
              onClick={() => {
                onEdit('import');
              }}
            >
              <FileUp aria-hidden /> Import…
            </Menu.Item>
            <Menu.Item
              className={menuStyles.item}
              disabled={full}
              onClick={() => {
                onEdit('create');
              }}
            >
              <Plus aria-hidden /> Create…
            </Menu.Item>
            <Menu.Item
              className={menuStyles.item}
              disabled={!onAskAgent}
              onClick={() => onAskAgent?.(themePrompt)}
            >
              <Bot aria-hidden /> Ask an agent
            </Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
