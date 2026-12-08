/**
 * Themes. One palette colours the whole window: the chrome, the terminal's sixteen colours and
 * the diff's syntax, so a theme never looks pasted together. Each family has a light and a dark
 * palette; the appearance setting picks between them.
 */

export interface Palette {
  /** The canvas: the terminal's background, which the panels float over. */
  readonly bg: string;
  /** Panels, menus and fields. */
  readonly surface: string;
  readonly fg: string;
  /** Secondary text. At least 4.5:1 on `surface` and on `bg`. */
  readonly dim: string;
  /** Tertiary text and glyphs: at least 3:1 on `surface`. */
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
  /** A bundled Shiki theme that colours code in diffs. */
  readonly syntax: string;
}

export interface ThemeFamily {
  readonly id: string;
  readonly name: string;
  readonly light: Palette;
  readonly dark: Palette;
}

export const themeFamilies = [
  {
    id: 'disnodo',
    name: 'Disnodo',
    dark: {
      bg: '#0b0c10',
      surface: '#15171d',
      fg: '#e4e6ec',
      dim: '#a7acb8',
      faint: '#767b88',
      line: '#262931',
      accent: '#b9a6ff',
      red: '#ff6b7d',
      green: '#7fe0a3',
      yellow: '#f4c76e',
      blue: '#82b6ff',
      magenta: '#e39cff',
      cyan: '#6fe0dc',
      orange: '#ffa868',
      syntax: 'pierre-dark',
    },
    light: {
      bg: '#f6f5f1',
      surface: '#ffffff',
      fg: '#16171b',
      dim: '#4c5059',
      faint: '#7a7e88',
      line: '#e3e1db',
      accent: '#5b3fd8',
      red: '#c4273b',
      green: '#17794a',
      yellow: '#8f5c00',
      blue: '#1f5fc4',
      magenta: '#9a32b5',
      cyan: '#08767f',
      orange: '#b5510c',
      syntax: 'pierre-light',
    },
  },
  {
    id: 'tokyo-night',
    name: 'Tokyo Night',
    dark: {
      bg: '#1a1b26',
      surface: '#202233',
      fg: '#c0caf5',
      dim: '#a3acd4',
      faint: '#6b739c',
      line: '#2c3047',
      accent: '#7aa2f7',
      red: '#f7768e',
      green: '#9ece6a',
      yellow: '#e0af68',
      blue: '#7aa2f7',
      magenta: '#bb9af7',
      cyan: '#7dcfff',
      orange: '#ff9e64',
      syntax: 'tokyo-night',
    },
    light: {
      bg: '#e1e2e7',
      surface: '#eef0f4',
      fg: '#343b58',
      dim: '#4f5782',
      faint: '#6f779f',
      line: '#c8cbdb',
      accent: '#2e7de9',
      red: '#c6224f',
      green: '#4c6a2f',
      yellow: '#7f6136',
      blue: '#2e6fd0',
      magenta: '#8448d8',
      cyan: '#006a8e',
      orange: '#a25400',
      syntax: 'github-light',
    },
  },
  {
    id: 'catppuccin',
    name: 'Catppuccin',
    dark: {
      bg: '#1e1e2e',
      surface: '#262637',
      fg: '#cdd6f4',
      dim: '#acb2cc',
      faint: '#7c8099',
      line: '#33344a',
      accent: '#cba6f7',
      red: '#f38ba8',
      green: '#a6e3a1',
      yellow: '#f9e2af',
      blue: '#89b4fa',
      magenta: '#f5c2e7',
      cyan: '#94e2d5',
      orange: '#fab387',
      syntax: 'catppuccin-mocha',
    },
    light: {
      bg: '#eff1f5',
      surface: '#f8f9fb',
      fg: '#4c4f69',
      dim: '#5c5f77',
      faint: '#868aa0',
      line: '#d6d9e2',
      accent: '#8839ef',
      red: '#d20f39',
      green: '#347f22',
      yellow: '#a8680d',
      blue: '#1e66f5',
      magenta: '#c4389e',
      cyan: '#137f86',
      orange: '#d0510a',
      syntax: 'catppuccin-latte',
    },
  },
  {
    id: 'gruvbox',
    name: 'Gruvbox',
    dark: {
      bg: '#1d2021',
      surface: '#262828',
      fg: '#ebdbb2',
      dim: '#c4b598',
      faint: '#8f8277',
      line: '#363332',
      accent: '#8ec07c',
      red: '#fb4934',
      green: '#b8bb26',
      yellow: '#fabd2f',
      blue: '#83a598',
      magenta: '#d3869b',
      cyan: '#8ec07c',
      orange: '#fe8019',
      syntax: 'gruvbox-dark-hard',
    },
    light: {
      bg: '#f9f1cf',
      surface: '#fbf5dc',
      fg: '#3c3836',
      dim: '#5a514b',
      faint: '#857769',
      line: '#e2d4a8',
      accent: '#427b58',
      red: '#9d0006',
      green: '#68640c',
      yellow: '#956010',
      blue: '#076678',
      magenta: '#8f3f71',
      cyan: '#3a6e4e',
      orange: '#a23602',
      syntax: 'gruvbox-light-hard',
    },
  },
  {
    id: 'rose-pine',
    name: 'Rosé Pine',
    dark: {
      bg: '#191724',
      surface: '#211f30',
      fg: '#e0def4',
      dim: '#aeabc8',
      faint: '#7b7794',
      line: '#2c2942',
      accent: '#ebbcba',
      red: '#eb6f92',
      green: '#9ccfd8',
      yellow: '#f6c177',
      blue: '#5fa3c4',
      magenta: '#c4a7e7',
      cyan: '#ebbcba',
      orange: '#f6c177',
      syntax: 'rose-pine',
    },
    light: {
      bg: '#faf4ed',
      surface: '#fffaf3',
      fg: '#4d4870',
      dim: '#5f5a7e',
      faint: '#8a859a',
      line: '#ebe1d6',
      accent: '#b4637a',
      red: '#a8546c',
      green: '#286983',
      yellow: '#9c6414',
      blue: '#3f7d88',
      magenta: '#7d6798',
      cyan: '#b0605b',
      orange: '#9c6414',
      syntax: 'rose-pine-dawn',
    },
  },
] as const satisfies readonly ThemeFamily[];

export type ThemeFamilyId = (typeof themeFamilies)[number]['id'];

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

export const densities = ['compact', 'cozy'] as const;
export type Density = (typeof densities)[number];

/**
 * Fonts offered by name, each shipped with the app so it looks the same on every machine. The
 * name is what is stored; `family` is the face it loads as. `system-ui` is the platform's own.
 * Any other installed family can still be named.
 */
export const uiFonts = [
  { name: 'Inter Variable', label: 'Inter', family: "'Inter Variable'" },
  { name: 'Geist', label: 'Geist', family: "'Geist Variable'" },
  { name: 'IBM Plex Sans', label: 'IBM Plex Sans', family: "'IBM Plex Sans Variable'" },
  { name: 'system-ui', label: 'System', family: 'system-ui' },
] as const;
export const monoFonts = [
  { name: 'JetBrains Mono', label: 'JetBrains Mono', family: "'JetBrains Mono Variable'" },
  { name: 'Geist Mono', label: 'Geist Mono', family: "'Geist Mono Variable'" },
  { name: 'IBM Plex Mono', label: 'IBM Plex Mono', family: "'IBM Plex Mono'" },
  { name: 'Fira Code', label: 'Fira Code', family: "'Fira Code Variable'" },
] as const;

/** The CSS family a stored font name loads as: the shipped face, or an installed one by name. */
export function fontFamilyFor(name: string): string {
  return [...uiFonts, ...monoFonts].find((font) => font.name === name)?.family ?? `'${name}'`;
}

/** How the window looks, beyond light or dark. */
export interface Appearance {
  readonly family: ThemeFamilyId;
  readonly accent: AccentName;
  readonly density: Density;
  readonly uiFont: string;
  /** The interface's body text size, in pixels; every other size and line follows it. */
  readonly uiSize: number;
  readonly monoFont: string;
  /** The terminal's and the diff's font size, in pixels. */
  readonly monoSize: number;
}

export const defaultAppearance: Appearance = {
  family: 'disnodo',
  accent: 'theme',
  density: 'cozy',
  uiFont: 'Inter Variable',
  uiSize: 13,
  monoFont: 'JetBrains Mono',
  monoSize: 13,
};

export const monoSizeRange = { min: 10, max: 20 } as const;
export const uiSizeRange = { min: 11, max: 16 } as const;

export function themeFamily(id: string): ThemeFamily {
  return themeFamilies.find((family) => family.id === id) ?? themeFamilies[0];
}

/** The palette in use, with the chosen accent laid over the theme's own. */
export function paletteFor(appearance: Appearance, scheme: 'light' | 'dark'): Palette {
  const palette = themeFamily(appearance.family)[scheme];
  return appearance.accent === 'theme'
    ? palette
    : { ...palette, accent: palette[appearance.accent] };
}

/** Reads a stored appearance, keeping each value only while it is still a valid choice. */
export function parseAppearance(value: unknown): Appearance {
  const stored = (typeof value === 'object' && value !== null ? value : {}) as Record<
    string,
    unknown
  >;
  const pick = <T>(key: string, valid: (candidate: unknown) => candidate is T, fallback: T): T =>
    valid(stored[key]) ? stored[key] : fallback;
  // A family name goes into CSS inside quotes, so it keeps to the characters family names use.
  const isFontName = (candidate: unknown): candidate is string =>
    typeof candidate === 'string' && /^[\p{L}\p{N} ._-]{1,80}$/u.test(candidate);
  return {
    family: pick(
      'family',
      (candidate): candidate is ThemeFamilyId =>
        themeFamilies.some((family) => family.id === candidate),
      defaultAppearance.family,
    ),
    accent: pick(
      'accent',
      (candidate): candidate is AccentName => accentNames.includes(candidate as AccentName),
      defaultAppearance.accent,
    ),
    density: pick(
      'density',
      (candidate): candidate is Density => densities.includes(candidate as Density),
      defaultAppearance.density,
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
