import { parse, type ParseError } from 'jsonc-parser';
import { hexColour, luminance } from './theme-colour';

export type ColourScheme = 'light' | 'dark';

export const ansiNames = [
  'black',
  'red',
  'green',
  'yellow',
  'blue',
  'magenta',
  'cyan',
  'white',
] as const;
type AnsiName = (typeof ansiNames)[number];
export type AnsiToken = AnsiName | `bright-${AnsiName}`;

export const ansiKeys = ansiNames.flatMap((name) => {
  const capitalized = name.charAt(0).toUpperCase() + name.slice(1);
  return [
    [name, `terminal.ansi${capitalized}`],
    [`bright-${name}`, `terminal.ansiBright${capitalized}`],
  ] as const;
});

const colourKeys = [
  'editor.background',
  'editor.foreground',
  'foreground',
  'sideBar.background',
  'editorWidget.background',
  'descriptionForeground',
  'editorLineNumber.foreground',
  'panel.border',
  'editorGroup.border',
  'sideBar.border',
  'focusBorder',
  'button.background',
  'textLink.foreground',
  'editorCursor.foreground',
  'errorForeground',
  'editorError.foreground',
  'editorWarning.foreground',
  'gitDecoration.addedResourceForeground',
  'gitDecoration.deletedResourceForeground',
  'editorGutter.addedBackground',
  'editorGutter.deletedBackground',
  'terminal.background',
  'terminal.foreground',
  'terminalCursor.foreground',
  'terminal.selectionBackground',
  'editor.selectionBackground',
  ...ansiKeys.map(([, key]) => key),
];

export interface TokenRule {
  readonly scope?: string | string[];
  readonly settings: {
    readonly foreground?: string;
    readonly fontStyle?: string;
  };
}

export interface ThemeFile {
  readonly name: string;
  readonly type: ColourScheme;
  readonly colors: Readonly<Record<string, string>>;
  readonly tokenColors?: readonly TokenRule[];
}

export interface InstalledTheme {
  readonly id: string;
  readonly file: ThemeFile;
}

export const themeFileLimit = 256 * 1024;
export const themeLibraryLimit = 24;

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function tokenRules(value: unknown): TokenRule[] {
  if (!Array.isArray(value)) return [];
  const selector = (scope: unknown): scope is string =>
    typeof scope === 'string' && scope.length <= 2048 && /^[\w.*,+:> \t-]+$/.test(scope);
  return value.slice(0, 768).flatMap((raw) => {
    const { scope, settings } = record(raw);
    const entries = Array.isArray(scope) ? scope.slice(0, 64).filter(selector) : scope;
    const validScope = Array.isArray(entries) ? entries.length > 0 : selector(entries);
    if (scope !== undefined && !validScope) return [];
    const style = record(settings);
    const foreground = hexColour(style['foreground']);
    const fontStyle =
      typeof style['fontStyle'] === 'string' &&
      /^(?:(?:italic|bold|underline|strikethrough)(?: |$))*$/.test(style['fontStyle']) &&
      style['fontStyle'].length <= 40
        ? style['fontStyle']
        : undefined;
    if (foreground === undefined && fontStyle === undefined) return [];
    return [
      {
        ...(validScope && { scope: entries as string | string[] }),
        settings: {
          ...(foreground !== undefined && { foreground }),
          ...(fontStyle !== undefined && { fontStyle }),
        },
      },
    ];
  });
}

function themeFile(value: unknown, fallbackName: string): ThemeFile {
  const raw = record(value);
  const source = record(raw['colors']);
  if (raw['include'] !== undefined || typeof raw['tokenColors'] === 'string')
    throw new Error(
      'This theme references another file. Import a self-contained theme with its colors and tokenColors inlined.',
    );
  const colors = Object.fromEntries(
    colourKeys.flatMap((key) => {
      const colour = hexColour(source[key]);
      return colour ? [[key, colour]] : [];
    }),
  );
  const tokens = tokenRules(raw['tokenColors']);
  if (Object.keys(colors).length === 0 && tokens.length === 0)
    throw new Error(
      'This theme has no supported colors. Add an editor.background or a tokenColors rule.',
    );
  const background = colors['editor.background'] ?? colors['terminal.background'];
  const type =
    raw['type'] === 'light' || raw['type'] === 'hcLight'
      ? 'light'
      : raw['type'] === 'dark' || raw['type'] === 'hc' || raw['type'] === 'hcDark'
        ? 'dark'
        : background && luminance(background) > 0.179
          ? 'light'
          : 'dark';
  const name = (typeof raw['name'] === 'string' ? raw['name'] : fallbackName)
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .trim()
    .slice(0, 80);
  return {
    name: name || 'Untitled theme',
    type,
    colors,
    ...(tokens.length && { tokenColors: tokens }),
  };
}

export function readThemeJson(source: string): Record<string, unknown> {
  if (source.length > themeFileLimit || new TextEncoder().encode(source).length > themeFileLimit)
    throw new Error('Choose a theme file under 256 KB.');
  const errors: ParseError[] = [];
  const value: unknown = parse(source.replace(/^\uFEFF/, ''), errors, { allowTrailingComma: true });
  const [firstError] = errors;
  if (firstError) {
    const line = source.slice(0, firstError.offset).split('\n').length;
    throw new Error(`Check the JSON near line ${line}.`);
  }
  return record(value);
}

export function parseThemeImport(source: string, filename = 'Untitled theme'): ThemeFile {
  const file = themeFile(
    readThemeJson(source),
    filename.replace(/(?:-color-theme)?\.jsonc?$/i, ''),
  );
  if (new TextEncoder().encode(JSON.stringify(file, null, 2)).length > themeFileLimit)
    throw new Error('The theme is too large to share. Shorten its tokenColors rules.');
  return file;
}

export function parseThemeLibrary(value: unknown): readonly InstalledTheme[] {
  if (!Array.isArray(value)) return [];
  const themes = new Map<string, InstalledTheme>();
  for (const raw of value.slice(0, themeLibraryLimit)) {
    const { id, file } = record(raw);
    if (typeof id !== 'string' || !/^custom-[a-f\d-]{36}$/.test(id) || themes.has(id)) continue;
    try {
      const parsed = themeFile(file, 'Untitled theme');
      if (JSON.stringify(parsed).length <= themeFileLimit) themes.set(id, { id, file: parsed });
    } catch {
      // A damaged entry must not make the other themes or Settings inaccessible.
    }
  }
  return [...themes.values()];
}
