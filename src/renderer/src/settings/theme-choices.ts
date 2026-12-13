import type { ColourScheme, InstalledTheme } from '@shared/theme-file';
import { themeFamilies } from '@shared/themes';

export function themeChoices(
  scheme: ColourScheme,
  active: string,
  library: readonly InstalledTheme[],
) {
  return [
    ...themeFamilies
      .filter(({ id, bundledModes }) => id === active || bundledModes.includes(scheme))
      .map(({ id, name }) => ({ id, name, mode: scheme })),
    ...library.map(({ id, file }) => ({ id, name: file.name, mode: file.type })),
  ];
}

export function assignTheme(id: string, scheme: ColourScheme) {
  return scheme === 'light' ? { lightTheme: id } : { darkTheme: id };
}
