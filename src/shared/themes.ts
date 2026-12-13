import type { Appearance } from './appearance';
import { themeFamilies } from './bundled-themes';
import { readableColour } from './theme-colour';
import type { ColourScheme, InstalledTheme, TokenRule } from './theme-file';
import { resolveTheme, type SyntaxColours, type TerminalColours } from './resolve-theme';

export interface Palette {
  /** Work area and editor background. */
  readonly bg: string;
  readonly surface: string;
  readonly fg: string;
  /** At least 4.5:1 on `surface` and on `bg`. */
  readonly dim: string;
  /** At least 3:1 on `surface`. */
  readonly faint: string;
  readonly line: string;
  readonly accent: string;
  readonly red: string;
  readonly green: string;
  readonly yellow: string;
  readonly blue: string;
  readonly magenta: string;
  readonly cyan: string;
  readonly orange: string;
  /** A bundled or imported Shiki theme name. */
  readonly syntax: string;
  readonly syntaxColours?: SyntaxColours;
  readonly tokenColors?: readonly TokenRule[];
  readonly terminal?: TerminalColours;
}

export interface ThemeFamily {
  readonly id: string;
  readonly name: string;
  readonly bundledModes: readonly ColourScheme[];
  readonly light?: Palette;
  readonly dark?: Palette;
}

export { themeFamilies };

export const accentNames = [
  'theme',
  'red',
  'orange',
  'yellow',
  'green',
  'cyan',
  'blue',
  'magenta',
] as const;
export type AccentName = (typeof accentNames)[number];
export type Accent = AccentName | `#${string}`;

export const densities = ['compact', 'cozy'] as const;
export type Density = (typeof densities)[number];

export function themeIdFor(appearance: Appearance, scheme: ColourScheme): string {
  return scheme === 'light' ? appearance.lightTheme : appearance.darkTheme;
}

const resolvedThemes = new WeakMap<InstalledTheme['file'], Palette>();

export function themePalette(
  id: string,
  scheme: ColourScheme,
  library: readonly InstalledTheme[],
): Palette {
  const builtIn = themeFamilies.find((family) => family.id === id)?.[scheme];
  if (builtIn) return builtIn;
  const theme = library.find((item) => item.id === id && item.file.type === scheme);
  const fallback = themeFamilies[0][scheme];
  if (!theme) return fallback;
  const cached = resolvedThemes.get(theme.file);
  if (cached) return cached;
  const palette = resolveTheme(theme.file, fallback, theme.id);
  resolvedThemes.set(theme.file, palette);
  return palette;
}

export function withAccent(palette: Palette, accent: Accent): Palette {
  if (accent === 'theme') return palette;
  const colour = isCustomAccent(accent) ? accent : palette[accent];
  return { ...palette, accent: readableColour(colour, [palette.bg, palette.surface], 4.5) };
}

export function isCustomAccent(accent: string): accent is `#${string}` {
  return /^#[a-f\d]{6}$/i.test(accent);
}

export function paletteFor(appearance: Appearance, scheme: ColourScheme): Palette {
  return withAccent(
    themePalette(themeIdFor(appearance, scheme), scheme, appearance.themeLibrary),
    appearance.accent,
  );
}
