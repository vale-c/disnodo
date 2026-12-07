import styles from './Kbd.module.css';

/** A keyboard shortcut hint. */
export function Kbd({ children }: { readonly children: string }) {
  return (
    <kbd className={styles.kbd} data-voice="key">
      {children}
    </kbd>
  );
}
