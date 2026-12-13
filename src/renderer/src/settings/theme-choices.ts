import type { ColourScheme, InstalledTheme } from '@shared/theme-file';
import { themeFamilies } from '@shared/themes';

export function themeChoices(scheme: ColourScheme, library: readonly InstalledTheme[]) {
  return [
    ...themeFamilies.map((family) => ({
      id: family.id,
      name: family.name,
      mode: family[scheme] ? scheme : ('dark' as const),
    })),
    ...library.map(({ id, file }) => ({ id, name: file.name, mode: file.type })),
  ];
}

export function assignTheme(id: string, scheme: ColourScheme) {
  return scheme === 'light' ? { lightTheme: id } : { darkTheme: id };
}
