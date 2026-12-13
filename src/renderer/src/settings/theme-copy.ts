import { getResolvedOrResolveTheme } from '@pierre/diffs';
import { ansiKeys, parseThemeImport, type ColourScheme, type ThemeFile } from '@shared/theme-file';
import type { Palette } from '@shared/themes';

export async function copyBuiltIn(
  name: string,
  type: ColourScheme,
  palette: Palette,
): Promise<ThemeFile> {
  const { bg, fg, surface, dim, faint, line, accent, red, green, yellow, blue, magenta, cyan } =
    palette;
  const { terminal } = palette;
  const tokenColors =
    palette.tokenColors ??
    (await getResolvedOrResolveTheme(palette.syntax, 'shiki-js')).textmate?.settings;
  return parseThemeImport(
    JSON.stringify({
      name: `${name} copy`,
      type,
      colors: {
        'editor.background': bg,
        'editor.foreground': fg,
        'sideBar.background': surface,
        descriptionForeground: dim,
        focusBorder: accent,
        'panel.border': line,
        'editorLineNumber.foreground': faint,
        'gitDecoration.deletedResourceForeground': red,
        'gitDecoration.addedResourceForeground': green,
        'editorWarning.foreground': yellow,
        'terminal.ansiRed': red,
        'terminal.ansiGreen': green,
        'terminal.ansiYellow': yellow,
        'terminal.ansiBlue': blue,
        'terminal.ansiMagenta': magenta,
        'terminal.ansiCyan': cyan,
        ...(terminal && {
          'terminal.background': terminal.background,
          'terminal.foreground': terminal.foreground,
          'terminalCursor.foreground': terminal.cursor,
          'terminal.selectionBackground': terminal.selection,
          ...Object.fromEntries(
            ansiKeys.flatMap(([name, key]) => {
              const colour = terminal.ansi[name];
              return colour ? [[key, colour]] : [];
            }),
          ),
        }),
      },
      tokenColors,
    }),
  );
}

export function exportTheme(file: ThemeFile) {
  const blob = new Blob([JSON.stringify(file, null, 2) + '\n'], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${file.name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'theme'}.json`;
  link.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}
