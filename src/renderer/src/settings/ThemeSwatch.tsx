import type { Palette } from '@shared/themes';
import { ropeSize, ropeStrands } from './theme-rope';
import styles from './ThemePicker.module.css';

export function ThemeSwatch({ palette }: { readonly palette: Palette }) {
  const colours = [palette.fg, palette.accent, palette.blue, palette.green, palette.yellow];
  return (
    <span
      className={styles.swatchPreview}
      aria-hidden
      style={{ background: palette.bg, borderColor: palette.line }}
    >
      <svg viewBox={`0 0 ${ropeSize.width} ${ropeSize.height}`} shapeRendering="crispEdges">
        {ropeStrands.map((path, index) => (
          <path key={index} d={path} fill={colours[index]} />
        ))}
      </svg>
    </span>
  );
}
