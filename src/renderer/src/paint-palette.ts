import { codeScopes, diffBackgrounds, type SyntaxColours } from '@shared/resolve-theme';
import { contrast, opaqueColour, readableColour } from '@shared/theme-colour';
import { ansiNames, type ColourScheme } from '@shared/theme-file';
import type { AccentName, Palette } from '@shared/themes';

export function paintPalette(
  root: HTMLElement,
  palette: Palette,
  scheme: ColourScheme,
  accent: AccentName,
): void {
  const set = (name: string, value: string) => {
    root.style.setProperty(`--${name}`, value);
  };
  const mix = (one: string, share: number, other: string) =>
    `color-mix(in oklab, ${one} ${share}%, ${other})`;
  const dark = scheme === 'dark';

  const { syntaxColours, terminal } = palette;
  for (const key of [
    'bg',
    'surface',
    'fg',
    'dim',
    'faint',
    'line',
    'accent',
    'red',
    'green',
    'yellow',
    'blue',
    'magenta',
    'cyan',
    'orange',
  ] as const) {
    set(`palette-${key}`, palette[key]);
  }
  const onAccent = dark ? palette.bg : '#ffffff';
  set('accent', palette.accent);
  set(
    'on-accent',
    contrast(palette.accent, onAccent) >= 4.5
      ? onAccent
      : readableColour(onAccent, [palette.accent]),
  );
  for (const key of Object.keys(codeScopes) as (keyof SyntaxColours)[]) {
    const variable = `--syntax-${key}`;
    const colour = syntaxColours?.[key];
    if (colour) root.style.setProperty(variable, colour);
    else root.style.removeProperty(variable);
  }
  const diff = diffBackgrounds(palette);
  set('diff-added', diff.added);
  set('diff-removed', diff.removed);

  set('surface-work', palette.bg);
  set('surface-base', palette.surface);
  set('surface-raised', mix(palette.fg, dark ? 5 : 2, palette.surface));
  set('surface-hover', mix(palette.fg, dark ? 7 : 5, palette.surface));
  set('surface-selected', mix(palette.accent, dark ? 16 : 12, palette.surface));
  set('surface-panel', mix(palette.surface, dark ? 90 : 88, 'transparent'));
  set('border-subtle', palette.line);
  set('border-strong', mix(palette.fg, dark ? 14 : 16, palette.line));
  set('text-primary', palette.fg);
  set('text-secondary', mix(palette.fg, 30, palette.dim));
  set('text-tertiary', palette.dim);
  set('text-faint', palette.faint);
  set('text-attention', palette.yellow);
  set('focus-ring', palette.accent);
  set('state-attention', dark ? palette.yellow : palette.orange);
  set('state-activity', palette.blue);
  set('state-success', palette.green);
  set('state-danger', palette.red);
  set(
    'shadow-panel',
    dark
      ? '0 0 0 1px oklch(0 0 0 / 0.35), 0 12px 32px oklch(0 0 0 / 0.35)'
      : '0 0 0 1px oklch(0.2 0.02 260 / 0.06), 0 10px 28px oklch(0.2 0.02 260 / 0.08)',
  );

  const terminalBg = terminal?.background ?? palette.bg;
  const terminalFg = terminal?.foreground ?? palette.fg;
  const cursor =
    (accent === 'theme' ? terminal?.cursor : undefined) ??
    readableColour(palette.accent, [terminalBg], 3);
  set('terminal-background', terminalBg);
  set('terminal-foreground', terminalFg);
  set('terminal-cursor', cursor);
  const selection = `${cursor}4d`;
  set(
    'terminal-selection',
    (accent === 'theme' ? terminal?.selection : undefined) ??
      (contrast(terminalFg, opaqueColour(selection, terminalBg)) >= 4.5
        ? selection
        : `${cursor}1a`),
  );
  const ansi = {
    black: dark ? palette.line : palette.fg,
    red: palette.red,
    green: palette.green,
    yellow: palette.yellow,
    blue: palette.blue,
    magenta: palette.magenta,
    cyan: palette.cyan,
    white: dark ? palette.dim : palette.faint,
  };
  const bright = { ...ansi, black: palette.faint, white: dark ? palette.fg : palette.dim };
  for (const name of ansiNames) {
    set(`terminal-${name}`, terminal?.ansi[name] ?? ansi[name]);
    set(`terminal-bright-${name}`, terminal?.ansi[`bright-${name}`] ?? bright[name]);
  }
}
