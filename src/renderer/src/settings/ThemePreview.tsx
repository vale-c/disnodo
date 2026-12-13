import { CodeXml, PanelLeft, Terminal, X } from 'lucide-react';
import type { CSSProperties } from 'react';
import { diffBackgrounds } from '@shared/resolve-theme';
import { readableColour } from '@shared/theme-colour';
import type { Palette } from '@shared/themes';
import styles from './ThemePicker.module.css';

export function ThemePreview({ palette }: { readonly palette: Palette }) {
  const { bg, surface, fg, dim, line, accent, terminal, syntaxColours } = palette;
  const diff = diffBackgrounds(palette);
  const terminalBg = terminal?.background ?? bg;
  const output = readableColour(terminal?.ansi.green ?? palette.green, [terminalBg]);
  return (
    <div
      className={styles.preview}
      style={
        {
          '--preview-bg': bg,
          '--preview-surface': surface,
          '--preview-border': line,
          color: fg,
        } as CSSProperties
      }
      aria-hidden
    >
      <div className={styles.miniSidebar}>
        <span>
          <PanelLeft /> Tasks
        </span>
        <span className={styles.miniTask} style={{ borderColor: accent, color: fg }}>
          Build & review
        </span>
      </div>
      <div className={styles.miniMain}>
        <div className={styles.miniTab}>
          <CodeXml style={{ color: accent }} /> theme.ts <X />
        </div>
        <div className={styles.miniDiff} style={{ background: diff.removed }}>
          <span style={{ color: palette.red }}>−</span>
          <code>
            <b style={{ color: syntaxColours?.keyword ?? palette.magenta }}>const</b> theme ={' '}
            <b style={{ color: syntaxColours?.string ?? palette.green }}>&quot;default&quot;</b>;
          </code>
        </div>
        <div className={styles.miniDiff} style={{ background: diff.added }}>
          <span style={{ color: palette.green }}>+</span>
          <code>
            <b style={{ color: syntaxColours?.keyword ?? palette.magenta }}>const</b> theme ={' '}
            <b style={{ color: syntaxColours?.string ?? palette.green }}>&quot;mine&quot;</b>;
          </code>
        </div>
        <div
          className={styles.miniTerminal}
          style={{ background: terminalBg, color: terminal?.foreground ?? fg }}
        >
          <Terminal style={{ color: dim }} />
          <code>pnpm check</code>
          <span className={styles.ansi} style={{ color: output }}>
            ✓ passed
          </span>
        </div>
      </div>
    </div>
  );
}
