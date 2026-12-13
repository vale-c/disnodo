import { Search } from 'lucide-react';
import { ariaShortcut, shortcutLabel } from '../platform';
import { Button } from '../ui/Button';
import styles from './CommandPalette.module.css';

export function PaletteButton({
  className,
  onClick,
}: {
  readonly className?: string | undefined;
  readonly onClick: () => void;
}) {
  const shortcut = shortcutLabel('palette.toggle');
  return (
    <Button
      className={className ? `${styles.trigger} ${className}` : styles.trigger}
      variant="quiet"
      aria-label="Search tasks and commands"
      aria-keyshortcuts={ariaShortcut('palette.toggle')}
      aria-haspopup="dialog"
      title={`Search tasks and commands (${shortcut})`}
      shortcut={shortcut}
      onClick={onClick}
    >
      <Search aria-hidden /> Search
    </Button>
  );
}
