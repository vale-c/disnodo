import { getResolvedOrResolveTheme } from '@pierre/diffs';
import { parseThemeImport, type ColourScheme, type ThemeFile } from '@shared/theme-file';
import type { Palette } from '@shared/themes';

export async function copyBuiltIn(
  name: string,
  type: ColourScheme,
  palette: Palette,
): Promise<ThemeFile> {
  const { bg, fg, surface, dim, faint, line, accent, red, green, yellow, blue, magenta, cyan } =
    palette;
  const { textmate } = await getResolvedOrResolveTheme(palette.syntax, 'shiki-js');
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
      },
      tokenColors: textmate?.settings,
    }),
  );
}
