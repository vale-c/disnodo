import type { ButtonHTMLAttributes } from 'react';
import { Kbd } from './Kbd';
import styles from './Button.module.css';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** `primary` for the one action a view exists for; `secondary` otherwise. */
  readonly variant?: 'primary' | 'secondary' | 'quiet' | 'danger';
  readonly shortcut?: string | undefined;
}

/** A labelled action, optionally with its shortcut. */
export function Button({
  variant = 'secondary',
  shortcut,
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
      data-voice="label"
      {...rest}
    >
      <span>{children}</span>
      {shortcut && <Kbd>{shortcut}</Kbd>}
    </button>
  );
}
