import { Gauge, Settings } from 'lucide-react';
import { shortcutLabel } from '../platform';
import { IconButton } from '../ui/IconButton';
import styles from './Sidebar.module.css';

export function SidebarFooter(props: {
  readonly onOpenSettings: () => void;
  readonly onOpenUsage: () => void;
}) {
  return (
    <footer className={styles.footer}>
      <IconButton label="Usage" onClick={props.onOpenUsage}>
        <Gauge />
      </IconButton>
      <IconButton
        label="Settings"
        shortcut={shortcutLabel('settings.open')}
        onClick={props.onOpenSettings}
      >
        <Settings />
      </IconButton>
    </footer>
  );
}
