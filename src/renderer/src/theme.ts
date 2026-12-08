import { useSyncExternalStore } from 'react';
import {
  defaultAppearance,
  fontFamilyFor,
  paletteFor,
  parseAppearance,
  type Appearance,
  type Palette,
} from '@shared/themes';

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
const cacheKey = 'disnodo.appearance';

let appearance: Appearance = readCached();
/** Bumped whenever the colours or fonts on screen change. */
let version = 0;
const listeners = new Set<() => void>();

function readCached(): Appearance {
  try {
    return parseAppearance(JSON.parse(localStorage.getItem(cacheKey) ?? 'null'));
  } catch {
    return defaultAppearance;
  }
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  darkQuery.addEventListener('change', onChange);
  return () => {
    listeners.delete(onChange);
    darkQuery.removeEventListener('change', onChange);
  };
}

const scheme = (): 'light' | 'dark' => (darkQuery.matches ? 'dark' : 'light');

/** The active appearance, following the operating system or the theme setting. */
export function useColorScheme(): 'light' | 'dark' {
  return useSyncExternalStore(subscribe, scheme);
}

/** The palette on screen; components that paint outside CSS re-read it when it changes. */
export function usePalette(): { palette: Palette; appearance: Appearance; version: number } {
  // Every change, light or dark included, repaints and so moves the version.
  const seen = useSyncExternalStore(subscribe, () => version);
  return { palette: paletteFor(appearance, scheme()), appearance, version: seen };
}

export const currentAppearance = (): Appearance => appearance;

/** Takes a new appearance: paints it now and remembers it for the next launch's first frame. */
export function setAppearance(next: Appearance): void {
  appearance = next;
  try {
    localStorage.setItem(cacheKey, JSON.stringify(next));
  } catch {
    // Without storage the next launch starts from the defaults, then the settings arrive.
  }
  paint();
}

/** Sets every colour and font token from the palette for the current light or dark. */
function paint(): void {
  const palette = paletteFor(appearance, scheme());
  const root = document.documentElement;
  const set = (name: string, value: string) => {
    root.style.setProperty(`--${name}`, value);
  };
  const mix = (one: string, share: number, other: string) =>
    `color-mix(in oklab, ${one} ${share}%, ${other})`;
  const dark = scheme() === 'dark';

  // The palette's own names, for styles that speak in them.
  for (const [key, value] of Object.entries(palette) as [string, string][]) {
    if (key !== 'syntax') set(`palette-${key}`, value);
  }
  set('accent', palette.accent);
  set('on-accent', dark ? palette.bg : '#ffffff');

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

  set('terminal-background', palette.bg);
  set('terminal-foreground', palette.fg);
  set('terminal-cursor', palette.accent);
  set('terminal-selection', `${palette.accent}4d`);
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
  for (const [name, value] of Object.entries(ansi)) {
    set(`terminal-${name}`, value);
    set(`terminal-bright-${name}`, value);
  }
  set('terminal-bright-black', palette.faint);
  set('terminal-bright-white', dark ? palette.fg : palette.dim);

  const ui = fontFamilyFor(appearance.uiFont);
  const mono = fontFamilyFor(appearance.monoFont);
  set('font-ui', `${ui}, 'Inter Variable', system-ui, sans-serif`);
  set('font-mono', `${mono}, 'JetBrains Mono Variable', ui-monospace, monospace`);
  // A face loads on first use, after the terminal has measured its cells with a fallback. Once
  // both are in, everything that measures text is told the fonts changed, and measures again.
  void Promise.all([
    document.fonts.load(`13px ${ui}`),
    document.fonts.load(`13px ${mono}`),
    document.fonts.load(`bold 13px ${mono}`),
  ])
    .then(() => {
      version++;
      for (const listener of listeners) listener();
    })
    .catch(() => undefined);
  set('mono-size', `${appearance.monoSize}px`);
  set('ui-size', `${appearance.uiSize}px`);
  root.dataset.density = appearance.density;
  root.style.colorScheme = scheme();

  version++;
  for (const listener of listeners) listener();
}

darkQuery.addEventListener('change', paint);
paint();
