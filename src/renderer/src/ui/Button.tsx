import type { ButtonHTMLAttributes } from 'react';
import { Kbd } from './Kbd';
import styles from './Button.module.css';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly variant?: 'primary' | 'secondary' | 'quiet' | 'danger';
  readonly truncate?: boolean;
  readonly shortcut?: string | undefined;
}

export function Button({
  variant = 'secondary',
  shortcut,
  truncate,
  children,
  className,
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={className ? `${styles.button} ${className}` : styles.button}
      data-variant={variant}
      data-truncate={truncate ? '' : undefined}
      {...rest}
    >
      <span>{children}</span>
      {shortcut && <Kbd>{shortcut}</Kbd>}
    </button>
  );
}
