import { describe, expect, it } from 'vitest';
import { parseAppearance } from './appearance';
import { diffBackgrounds, resolveTheme } from './resolve-theme';
import { contrast } from './theme-colour';
import { parseThemeImport, themeFileLimit } from './theme-file';
import { paletteFor, themeFamilies } from './themes';

const id = 'custom-a192b931-59fa-467d-8fe1-67520fe0765e';

describe('theme files', () => {
  it('accepts JSONC and keeps only supported colour and TextMate data', () => {
    const file = parseThemeImport(
      `{
      // Based on a VS Code theme
      "colors": {
        "editor.background": "#abc",
        "terminal.ansiBrightBlue": "#ABCD",
        "foreground": "url(https://example.test/a)",
        "unsupported.color": "#123456",
      },
      "css": "body { display: none }",
      "tokenColors": [
        {"scope": ["keyword.control", "bad; selector"], "settings": {"foreground": "#765", "fontStyle": "bold", "background": "#111"}},
      ],
    }`,
      'Sample-color-theme.json',
    );
    expect(file).toEqual({
      name: 'Sample',
      type: 'light',
      colors: { 'editor.background': '#aabbcc', 'terminal.ansiBrightBlue': '#aabbccdd' },
      tokenColors: [
        { scope: ['keyword.control'], settings: { foreground: '#776655', fontStyle: 'bold' } },
      ],
    });
    expect(parseThemeImport(JSON.stringify(file))).toEqual(file);
  });

  it('rejects unusable sources and external file references', () => {
    expect(() => parseThemeImport('{\n"x": }')).toThrow('line 2');
    expect(() => parseThemeImport('[]')).toThrow('no supported colors');
    expect(() => parseThemeImport('{"include":"../base.json"}')).toThrow('self-contained');
    expect(() => parseThemeImport('{"tokenColors":"./base.tmTheme"}')).toThrow('self-contained');
    expect(() => parseThemeImport(' '.repeat(themeFileLimit + 1))).toThrow('256 KB');
  });

  it('repairs unreadable text on chrome, terminal and both sides of a diff', () => {
    const file = parseThemeImport(
      JSON.stringify({
        name: 'Difficult palette',
        colors: {
          'editor.background': '#27364f',
          'sideBar.background': '#dadada',
          'editor.foreground': '#2a374f',
          'terminal.background': '#1a1e2d',
          'terminal.foreground': '#191e2f',
          focusBorder: '#273651',
          'terminal.ansiBrightRed': '#f883a5',
        },
        tokenColors: [{ scope: 'comment', settings: { foreground: '#2a374f' } }],
      }),
    );
    const theme = resolveTheme(file, themeFamilies[0].dark, id);
    const diff = diffBackgrounds(theme);
    expect(theme.bg).toBe('#27364f');
    expect(theme.terminal?.ansi['bright-red']).toBe('#f883a5');
    for (const background of [theme.bg, theme.surface]) {
      expect(contrast(theme.fg, background)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(theme.accent, background)).toBeGreaterThanOrEqual(3);
    }
    expect(contrast(theme.terminal!.foreground, theme.terminal!.background)).toBeGreaterThanOrEqual(
      4.5,
    );
    for (const background of [theme.bg, diff.added, diff.removed]) {
      expect(contrast(theme.syntaxColours!.comment, background)).toBeGreaterThanOrEqual(4.5);
      expect(
        contrast(
          theme.tokenColors!.find((rule) => rule.scope === 'comment')!.settings.foreground!,
          background,
        ),
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('migrates the old family setting and recovers from missing or damaged theme entries', () => {
    const legacy = parseAppearance({ family: 'gruvbox' });
    expect(legacy.lightTheme).toBe('gruvbox');
    expect(legacy.darkTheme).toBe('gruvbox');
    const file = parseThemeImport('{"type":"dark","colors":{"editor.background":"#0d131b"}}');
    const library = [
      { id, file },
      { id: 'custom-b192b931-59fa-467d-8fe1-67520fe0765e', file: {} },
    ];
    const appearance = parseAppearance({
      themeLibrary: library,
      darkTheme: id,
      lightTheme: id,
      accent: 'cyan',
    });
    expect(appearance.themeLibrary).toHaveLength(1);
    expect(appearance.lightTheme).toBe('disnodo');
    const palette = paletteFor(appearance, 'dark');
    expect(palette.bg).toBe('#0d131b');
    expect(palette.accent).toBe(palette.cyan);
    expect(palette.tokenColors).not.toHaveLength(0);
    expect(parseAppearance({ ...appearance, themeLibrary: [] }).darkTheme).toBe('disnodo');
  });
});
