import type { ColourScheme, InstalledTheme } from '@shared/theme-file';
import { themeFamilies, type ThemeFamily } from '@shared/themes';

export function themeChoices(scheme: ColourScheme, library: readonly InstalledTheme[]) {
  return [
    ...themeFamilies
      .filter((family) => family[scheme])
      .map(({ id, name, collection }: ThemeFamily) => ({
        id,
        name,
        mode: scheme,
        group: collection ?? ('core' as const),
      })),
    ...library.map(({ id, file }) => ({
      id,
      name: file.name,
      mode: file.type,
      group: 'installed' as const,
    })),
  ];
}

export function assignTheme(id: string, scheme: ColourScheme) {
  return scheme === 'light' ? { lightTheme: id } : { darkTheme: id };
}
