import { registerCustomTheme } from '@pierre/diffs';
import type { ColourScheme } from '@shared/theme-file';
import type { Palette } from '@shared/themes';

const registered = new Set<string>();

export function registerDiffTheme(palette: Palette, scheme: ColourScheme): void {
  const { syntax, tokenColors, bg, fg } = palette;
  if (tokenColors && !registered.has(syntax)) {
    registerCustomTheme(syntax, () =>
      Promise.resolve({
        name: syntax,
        type: scheme,
        colors: { 'editor.background': bg, 'editor.foreground': fg },
        tokenColors: [...tokenColors],
      }),
    );
    registered.add(syntax);
  }
}
