import type { ButtonHTMLAttributes, ReactNode } from 'react';
import styles from './IconButton.module.css';

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Accessible name, also shown as the native tooltip. */
  readonly label: string;
  /** Shortcut appended to the tooltip, e.g. "Ctrl+Shift+R". */
  readonly shortcut?: string | undefined;
  readonly children: ReactNode;
}

export function IconButton({ label, shortcut, children, className, ...rest }: IconButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={shortcut ? `${label} (${shortcut})` : label}
      className={className ? `${styles.button} ${className}` : styles.button}
      {...rest}
    >
      {children}
    </button>
  );
}
