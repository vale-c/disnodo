import { contrast, mixColour, opaqueColour, readableColour } from './theme-colour';
import { ansiKeys, type AnsiToken, type ThemeFile, type TokenRule } from './theme-file';
import type { Palette } from './themes';

export const codeScopes = {
  keyword: ['keyword.control', 'keyword', 'storage.type', 'storage'],
  string: ['string.quoted', 'string'],
  constant: ['constant.numeric', 'constant.language', 'constant'],
  escape: ['constant.character.escape', 'string.regexp'],
  comment: ['comment.line', 'comment'],
  function: ['entity.name.function', 'support.function'],
  type: ['entity.name.type', 'entity.name.class', 'support.type', 'support.class'],
  tag: ['entity.name.tag'],
  property: ['variable.other.property', 'meta.object-literal.key', 'entity.other.attribute-name'],
} as const;

export type SyntaxColours = Record<keyof typeof codeScopes, string>;

export interface TerminalColours {
  readonly background: string;
  readonly foreground: string;
  readonly cursor?: string;
  readonly selection?: string;
  readonly ansi: Partial<Record<AnsiToken, string>>;
}

function scopedColour(rules: readonly TokenRule[], scopes: readonly string[]): string | undefined {
  for (const scope of scopes) {
    let candidate: string | undefined;
    let specificity = 0;
    for (const rule of rules) {
      if (!rule.scope || !rule.settings.foreground) continue;
      const selectors = Array.isArray(rule.scope) ? rule.scope : [rule.scope];
      for (const selector of selectors.flatMap((entry) => entry.split(','))) {
        const name = selector.trim();
        if (name.length >= specificity && (scope === name || scope.startsWith(name + '.'))) {
          candidate = rule.settings.foreground;
          specificity = name.length;
        }
      }
    }
    if (candidate) return candidate;
  }
  return undefined;
}

export function diffBackgrounds(palette: Pick<Palette, 'bg' | 'red' | 'green'>) {
  return {
    removed: mixColour(palette.bg, palette.red, 0.1),
    added: mixColour(palette.bg, palette.green, 0.1),
  };
}

export function resolveTheme(file: ThemeFile, fallback: Palette, id: string): Palette {
  const { colors, type } = file;
  const dark = type === 'dark';
  const pick = (background: string, ...keys: string[]) => {
    for (const key of keys) {
      const colour = colors[key];
      if (colour && !(colour.length === 9 && colour.endsWith('00')))
        return opaqueColour(colour, background);
    }
    return undefined;
  };
  const defaultRule = file.tokenColors?.findLast((rule) => rule.scope === undefined)?.settings;
  const bg = pick(fallback.bg, 'editor.background', 'terminal.background') ?? fallback.bg;
  const defaultSurface = mixColour(bg, dark ? '#ffffff' : '#000000', dark ? 0.045 : 0.035);
  const mappedSurface = pick(bg, 'sideBar.background', 'editorWidget.background');
  const sameInk = (surface: string, ink: string) =>
    contrast(bg, ink) >= 5 && contrast(surface, ink) >= 5;
  const surface =
    mappedSurface && (sameInk(mappedSurface, '#ffffff') || sameInk(mappedSurface, '#000000'))
      ? mappedSurface
      : defaultSurface;
  const backgrounds = [bg, surface];
  const status = (colour: string | undefined, defaultColour: string) =>
    readableColour(colour ?? defaultColour, backgrounds, 3.5);
  const red = status(
    pick(
      bg,
      'gitDecoration.deletedResourceForeground',
      'editorGutter.deletedBackground',
      'editorError.foreground',
      'errorForeground',
      'terminal.ansiRed',
    ),
    fallback.red,
  );
  const green = status(
    pick(
      bg,
      'gitDecoration.addedResourceForeground',
      'editorGutter.addedBackground',
      'terminal.ansiGreen',
    ),
    fallback.green,
  );
  const accents = [
    'focusBorder',
    'button.background',
    'textLink.foreground',
    'editorCursor.foreground',
  ].flatMap((key) => {
    const colour = pick(bg, key);
    return colour ? [colour] : [];
  });
  const accent =
    accents.find((colour) =>
      backgrounds.every((background) => contrast(colour, background) >= 4.5),
    ) ?? readableColour(accents[0] ?? fallback.accent, backgrounds, 4.5);
  const diff = diffBackgrounds({ bg, red, green });
  const codeBackgrounds = [bg, diff.added, diff.removed];
  const fg = readableColour(
    pick(bg, 'editor.foreground', 'foreground') ??
      (defaultRule?.foreground && opaqueColour(defaultRule.foreground, bg)) ??
      fallback.fg,
    [surface, ...codeBackgrounds],
    5,
  );
  const border =
    pick(surface, 'panel.border', 'sideBar.border', 'editorGroup.border') ??
    mixColour(surface, fg, 0.15);
  const palette = {
    bg,
    surface,
    fg,
    red,
    green,
    accent,
    dim: readableColour(
      pick(bg, 'descriptionForeground') ?? mixColour(bg, fg, 0.7),
      backgrounds,
      4.8,
    ),
    faint: readableColour(
      pick(bg, 'editorLineNumber.foreground') ?? mixColour(bg, fg, 0.48),
      backgrounds,
      3,
    ),
    line: contrast(border, surface) > 2.2 ? mixColour(surface, border, 0.25) : border,
    yellow: status(pick(bg, 'editorWarning.foreground', 'terminal.ansiYellow'), fallback.yellow),
    blue: status(pick(bg, 'terminal.ansiBlue'), fallback.blue),
    magenta: status(pick(bg, 'terminal.ansiMagenta'), fallback.magenta),
    cyan: status(pick(bg, 'terminal.ansiCyan'), fallback.cyan),
    orange: status(pick(bg, 'terminal.ansiYellow'), fallback.orange),
  };
  const sources = {
    keyword: palette.magenta,
    string: palette.green,
    constant: palette.orange,
    escape: palette.cyan,
    comment: palette.faint,
    function: palette.blue,
    type: palette.yellow,
    tag: palette.red,
    property: palette.cyan,
  };
  const rules = file.tokenColors ?? [];
  const syntaxColours = {} as SyntaxColours;
  const fallbackRules: TokenRule[] = [];
  for (const key of Object.keys(codeScopes) as (keyof SyntaxColours)[]) {
    const scopes = codeScopes[key];
    const authored = scopedColour(rules, scopes);
    syntaxColours[key] = readableColour(
      opaqueColour(authored ?? sources[key], bg),
      codeBackgrounds,
    );
    if (!authored)
      fallbackRules.push({ scope: [...scopes], settings: { foreground: syntaxColours[key] } });
  }
  const tokenColors = [
    ...fallbackRules,
    ...rules
      .filter((rule) => rule.scope !== undefined)
      .map((rule) => {
        const colour = rule.settings.foreground;
        return colour
          ? {
              ...rule,
              settings: {
                ...rule.settings,
                foreground: readableColour(opaqueColour(colour, bg), codeBackgrounds),
              },
            }
          : rule;
      }),
  ];
  const terminalBg = pick(bg, 'terminal.background') ?? bg;
  const terminalFg = readableColour(pick(terminalBg, 'terminal.foreground') ?? fg, [terminalBg]);
  const cursor = pick(terminalBg, 'terminalCursor.foreground', 'editorCursor.foreground');
  const selection = pick(terminalBg, 'terminal.selectionBackground', 'editor.selectionBackground');
  const ansi = Object.fromEntries(
    ansiKeys.flatMap(([name, key]) => {
      const colour = pick(terminalBg, key);
      return colour ? [[name, colour]] : [];
    }),
  );
  return {
    ...palette,
    syntax: id,
    syntaxColours,
    tokenColors,
    terminal: {
      background: terminalBg,
      foreground: terminalFg,
      ...(cursor && { cursor: readableColour(cursor, [terminalBg], 3) }),
      ...(selection && contrast(terminalFg, selection) >= 4.5 && { selection }),
      ansi,
    },
  };
}
