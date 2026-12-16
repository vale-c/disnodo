import { isFontName, monoFonts, uiFonts } from './appearance-fonts';
import { parseThemeLibrary, type ColourScheme, type InstalledTheme } from './theme-file';
import { defaultArtwork, parseArtwork, type Artwork } from './artwork';
import {
  accentNames,
  densities,
  isCustomAccent,
  themeFamilies,
  type Accent,
  type AccentName,
  type Density,
} from './themes';

export interface Appearance {
  readonly lightTheme: string;
  readonly darkTheme: string;
  readonly themeLibrary: readonly InstalledTheme[];
  readonly accent: Accent;
  readonly density: Density;
  readonly artwork: Artwork;
  readonly uiFont: string;
  /** In pixels; every other size follows it. */
  readonly uiSize: number;
  readonly monoFont: string;
  /** In pixels. */
  readonly monoSize: number;
}

export const defaultAppearance: Appearance = {
  lightTheme: 'disnodo',
  darkTheme: 'disnodo',
  themeLibrary: [],
  accent: 'theme',
  density: 'cozy',
  artwork: defaultArtwork,
  uiFont: uiFonts[0].name,
  uiSize: 13,
  monoFont: monoFonts[0].name,
  monoSize: 13,
};

export const monoSizeRange = { min: 10, max: 20 } as const;
export const uiSizeRange = { min: 11, max: 16 } as const;

export function parseAppearance(value: unknown): Appearance {
  const stored = (typeof value === 'object' && value !== null ? value : {}) as Record<
    string,
    unknown
  >;
  const pick = <T>(key: string, valid: (candidate: unknown) => candidate is T, fallback: T): T =>
    valid(stored[key]) ? stored[key] : fallback;
  const themeLibrary = parseThemeLibrary(stored['themeLibrary']);
  const selected = (scheme: ColourScheme): string => {
    const id = stored[`${scheme}Theme`] ?? stored['family'];
    return typeof id === 'string' &&
      (themeFamilies.some((family) => family.id === id && family[scheme]) ||
        themeLibrary.some((theme) => theme.id === id && theme.file.type === scheme))
      ? id
      : defaultAppearance.lightTheme;
  };
  return {
    lightTheme: selected('light'),
    darkTheme: selected('dark'),
    themeLibrary,
    accent: pick(
      'accent',
      (candidate): candidate is Accent =>
        typeof candidate === 'string' &&
        (isCustomAccent(candidate) || accentNames.includes(candidate as AccentName)),
      defaultAppearance.accent,
    ),
    density: pick(
      'density',
      (candidate): candidate is Density => densities.includes(candidate as Density),
      defaultAppearance.density,
    ),
    // Before threads there were three drawings and an off. Only the off carries over.
    artwork: parseArtwork(
      stored['artwork'] ?? (stored['taskArtwork'] === 'off' ? { form: 'off' } : undefined),
    ),
    uiFont: pick('uiFont', isFontName, defaultAppearance.uiFont),
    uiSize: pick(
      'uiSize',
      (candidate): candidate is number =>
        typeof candidate === 'number' &&
        Number.isInteger(candidate) &&
        candidate >= uiSizeRange.min &&
        candidate <= uiSizeRange.max,
      defaultAppearance.uiSize,
    ),
    monoFont: pick('monoFont', isFontName, defaultAppearance.monoFont),
    monoSize: pick(
      'monoSize',
      (candidate): candidate is number =>
        typeof candidate === 'number' &&
        Number.isInteger(candidate) &&
        candidate >= monoSizeRange.min &&
        candidate <= monoSizeRange.max,
      defaultAppearance.monoSize,
    ),
  };
}
