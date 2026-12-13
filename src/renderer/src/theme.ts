import { useSyncExternalStore } from 'react';
import { fontFamilyFor, monoFonts, uiFonts } from '@shared/appearance-fonts';
import { defaultAppearance, parseAppearance, type Appearance } from '@shared/appearance';
import type { ColourScheme } from '@shared/theme-file';
import { paletteFor, themeIdFor, withAccent, type Accent, type Palette } from '@shared/themes';
import type { Theme } from '@shared/settings';
import { registerDiffTheme } from './changes/diff-theme';
import { paintPalette } from './paint-palette';

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
const cacheKey = 'disnodo.appearance';

const cached = readCached();
let appearance = cached.appearance;
let theme = cached.theme;
let version = 0;
let preview: ThemePreview | undefined;
let paintedPalette: Palette;

interface ThemePreview {
  readonly palette: Palette;
  readonly scheme: ColourScheme;
  readonly accent: Accent;
}

export function previewTheme(next?: ThemePreview): void {
  if (preview === next) return;
  preview = next;
  paint();
}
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

function readCached(): { appearance: Appearance; theme: Theme } {
  try {
    const data = JSON.parse(localStorage.getItem(cacheKey) ?? 'null') as {
      appearance?: unknown;
      theme?: unknown;
    } | null;
    return {
      appearance: parseAppearance(data?.appearance ?? data),
      theme: data?.theme === 'light' || data?.theme === 'dark' ? data.theme : 'system',
    };
  } catch {
    return { appearance: defaultAppearance, theme: 'system' };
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

const savedScheme = (): ColourScheme =>
  theme === 'system' ? (darkQuery.matches ? 'dark' : 'light') : theme;

export function useSavedScheme(): ColourScheme {
  return useSyncExternalStore(subscribe, savedScheme);
}

export function useColorScheme(): ColourScheme {
  return useSyncExternalStore(subscribe, () => preview?.scheme ?? savedScheme());
}

export function useFontFallback(token: FontToken): string | undefined {
  return useSyncExternalStore(subscribe, () => fontSelections[token].request?.fallback);
}

/** For components that paint outside CSS: `version` moves on every repaint. */
export function usePalette(): { palette: Palette; appearance: Appearance; version: number } {
  const seen = useSyncExternalStore(subscribe, () => version);
  return { palette: paintedPalette, appearance, version: seen };
}

export const currentAppearance = (): Appearance => appearance;

/** Cached so the next launch's first frame already has it. */
export function setAppearance(next: Appearance, nextTheme: Theme): void {
  appearance = next;
  theme = nextTheme;
  try {
    const themeLibrary = next.themeLibrary.filter(
      ({ id }) => id === themeIdFor(next, 'light') || id === themeIdFor(next, 'dark'),
    );
    localStorage.setItem(
      cacheKey,
      JSON.stringify({ appearance: { ...next, themeLibrary }, theme }),
    );
  } catch {
    // The next launch starts from the defaults until the settings arrive.
  }
  paint();
}

function paint(): void {
  const root = document.documentElement;
  const mode = preview?.scheme ?? savedScheme();
  const palette = preview
    ? withAccent(preview.palette, preview.accent)
    : paletteFor(appearance, mode);
  const syntax = registerDiffTheme(palette, mode);
  paintedPalette = syntax === palette.syntax ? palette : { ...palette, syntax };
  paintPalette(root, paintedPalette, mode, preview?.accent ?? appearance.accent);
  root.dataset.scheme = mode;
  root.toggleAttribute('data-theme-preview', Boolean(preview));

  selectFont('font-ui', appearance.uiFont);
  selectFont('font-mono', appearance.monoFont);
  root.style.setProperty('--mono-size', `${appearance.monoSize}px`);
  root.style.setProperty('--ui-size', `${appearance.uiSize}px`);
  root.dataset.density = appearance.density;
  root.style.colorScheme = mode;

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
