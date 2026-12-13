import { disnodoDark, disnodoLight, flexokiLight, gruvboxDark, nightOwl } from './curated-palettes';
import type { ThemeFamily } from './themes';

const disnodo = {
  id: 'disnodo',
  name: 'Disnodo',
  dark: disnodoDark,
  light: disnodoLight,
} as const satisfies ThemeFamily;

export const themeFamilies: readonly [typeof disnodo, ...ThemeFamily[]] = [
  disnodo,
  { id: 'night-owl', name: 'Night Owl', dark: nightOwl },
  { id: 'flexoki', name: 'Flexoki', light: flexokiLight },
  { id: 'gruvbox', name: 'Gruvbox', dark: gruvboxDark },
];
