import type { Palette } from '@shared/themes';
import styles from './ThemePicker.module.css';

export function ThemeSwatch({ palette }: { readonly palette: Palette }) {
  return (
    <span
      className={styles.chip}
      aria-hidden
      style={{ backgroundColor: palette.bg, color: palette.accent }}
    />
  );
}
