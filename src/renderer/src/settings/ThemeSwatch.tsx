import type { CSSProperties } from 'react';
import type { Palette } from '@shared/themes';
import styles from './ThemePicker.module.css';

export function ThemeSwatch({ palette }: { readonly palette: Palette }) {
  return (
    <span
      className={styles.swatchPreview}
      aria-hidden
      style={
        {
          '--swatch-bg': palette.bg,
          '--swatch-surface': palette.surface,
          '--swatch-line': palette.line,
          '--swatch-accent': palette.accent,
          '--swatch-dim': palette.dim,
          '--swatch-green': palette.green,
          '--swatch-blue': palette.blue,
        } as CSSProperties
      }
    >
      <span />
    </span>
  );
}
