import { useSyncExternalStore } from 'react';
import { fontFamilyFor, monoFonts, uiFonts } from '@shared/appearance-fonts';
import { defaultAppearance, parseAppearance, type Appearance } from '@shared/appearance';
import { paletteFor, type Palette } from '@shared/themes';
import type { Theme } from '@shared/settings';

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
const cacheKey = 'disnodo.appearance';

let appearance: Appearance = readCached();
let theme: Theme = 'system';
let version = 0;
const listeners = new Set<() => void>();

type FontToken = 'font-ui' | 'font-mono';

interface FontSelection {
  readonly defaultFont: { readonly family: string; readonly label: string };
  readonly systemLabel: string;
  request?: { readonly name: string; fallback?: string };
}

const fontSelections: Record<FontToken, FontSelection> = {
  'font-ui': { defaultFont: uiFonts[0], systemLabel: 'the system font' },
  'font-mono': { defaultFont: monoFonts[0], systemLabel: 'system monospace' },
};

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

const scheme = (): 'light' | 'dark' =>
  theme === 'system' ? (darkQuery.matches ? 'dark' : 'light') : theme;

export function useColorScheme(): 'light' | 'dark' {
  return useSyncExternalStore(subscribe, scheme);
}

export function useFontFallback(token: FontToken): string | undefined {
  return useSyncExternalStore(subscribe, () => fontSelections[token].request?.fallback);
}

/** For components that paint outside CSS: `version` moves on every repaint. */
export function usePalette(): { palette: Palette; appearance: Appearance; version: number } {
  const seen = useSyncExternalStore(subscribe, () => version);
  return { palette: paletteFor(appearance, scheme()), appearance, version: seen };
}

export const currentAppearance = (): Appearance => appearance;

/** Cached so the next launch's first frame already has it. */
export function setAppearance(next: Appearance, nextTheme: Theme): void {
  appearance = next;
  theme = nextTheme;
  try {
    localStorage.setItem(cacheKey, JSON.stringify(next));
  } catch {
    // The next launch starts from the defaults until the settings arrive.
  }
  paint();
}

function paint(): void {
  const palette = paletteFor(appearance, scheme());
  const root = document.documentElement;
  const set = (name: string, value: string) => {
    root.style.setProperty(`--${name}`, value);
  };
  const mix = (one: string, share: number, other: string) =>
    `color-mix(in oklab, ${one} ${share}%, ${other})`;
  const dark = scheme() === 'dark';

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

  selectFont('font-ui', appearance.uiFont);
  selectFont('font-mono', appearance.monoFont);
  set('mono-size', `${appearance.monoSize}px`);
  set('ui-size', `${appearance.uiSize}px`);
  root.dataset.density = appearance.density;
  root.style.colorScheme = scheme();

  publish();
}

function selectFont(token: FontToken, name: string): void {
  const selection = fontSelections[token];
  if (selection.request?.name === name) return;
  const request: NonNullable<FontSelection['request']> = { name };
  selection.request = request;
  const family = fontFamilyFor(name);
  const defaultFamily = selection.defaultFont.family;
  const bold = token === 'font-mono';
  const system = `var(--${token}-system)`;
  const apply = (stack: string, fallback?: string) => {
    if (selection.request !== request) return;
    if (fallback !== undefined) request.fallback = fallback;
    document.documentElement.style.setProperty(`--${token}`, stack);
    publish();
  };
  if (token === 'font-ui' && family === 'system-ui') {
    apply(system);
    return;
  }

  const ready = fontIsReady(family, bold);
  const defaultReady = family === defaultFamily ? ready : fontIsReady(defaultFamily, bold);
  void Promise.all([ready, defaultReady]).then(([available, defaultAvailable]) => {
    const stack = [system];
    if (defaultAvailable && family !== defaultFamily) stack.unshift(defaultFamily);
    stack.unshift(family);
    const fallback = defaultAvailable ? selection.defaultFont.label : selection.systemLabel;
    apply(stack.join(', '), available ? undefined : fallback);
  });
}

async function fontIsReady(family: string, bold: boolean): Promise<boolean> {
  if (family === 'system-ui') return true;
  try {
    // xterm measures its cells with W.
    const normal = document.fonts.load(`13px ${family}`, 'W');
    const [regular, heavy] = await Promise.all([
      normal,
      bold ? document.fonts.load(`bold 13px ${family}`, 'W') : normal,
    ]);
    if (regular.length > 0 && heavy.length > 0) {
      if (bold) {
        // xterm caches per-glyph widths, including fallback widths while a subset loads.
        const subsets = [...document.fonts].filter((face) => face.family === regular[0]?.family);
        await Promise.allSettled(subsets.map((face) => face.load()));
      }
      return true;
    }
    return regular.length + heavy.length === 0 && matchesInstalledFont(family);
  } catch {
    return false;
  }
}

function matchesInstalledFont(family: string): boolean {
  // FontFaceSet returns no faces for local CSS matches. Compare their rendered metrics with
  // two generics so a family that is itself one of those defaults can still be detected.
  const context = new OffscreenCanvas(1, 1).getContext('2d');
  if (!context) return false;
  return ['serif', 'monospace'].some((generic) => {
    const sample = 'Wim0123456789Ag';
    context.font = `32px ${generic}`;
    const fallback = context.measureText(sample);
    context.font = `32px ${family}, ${generic}`;
    const selected = context.measureText(sample);
    return (
      selected.width !== fallback.width ||
      selected.actualBoundingBoxAscent !== fallback.actualBoundingBoxAscent ||
      selected.actualBoundingBoxDescent !== fallback.actualBoundingBoxDescent
    );
  });
}

function publish(): void {
  version++;
  for (const listener of listeners) listener();
}

darkQuery.addEventListener('change', paint);
paint();
