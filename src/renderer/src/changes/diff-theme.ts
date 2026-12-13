import { registerCustomTheme } from '@pierre/diffs';
import type { ColourScheme } from '@shared/theme-file';
import type { Palette } from '@shared/themes';

const revisions = new Map<string, string>();
const resolved = new WeakMap<NonNullable<Palette['tokenColors']>, string>();

export function registerDiffTheme(palette: Palette, scheme: ColourScheme): string {
  const { syntax, tokenColors, bg, fg } = palette;
  if (!tokenColors) return syntax;
  const cached = resolved.get(tokenColors);
  if (cached) return cached;
  // Pierre registrations are immutable. Reuse an identical revision, even after an IPC round-trip.
  const key = JSON.stringify([scheme, bg, fg, tokenColors]);
  const existing = revisions.get(key);
  if (existing) {
    resolved.set(tokenColors, existing);
    return existing;
  }
  const name = `disnodo-theme-${revisions.size}`;
  registerCustomTheme(name, () =>
    Promise.resolve({
      name,
      type: scheme,
      colors: { 'editor.background': bg, 'editor.foreground': fg },
      tokenColors: [...tokenColors],
    }),
  );
  revisions.set(key, name);
  resolved.set(tokenColors, name);
  return name;
}
