import {
  catppuccinLatte,
  catppuccinMocha,
  kanagawaDragon,
  poimandresStorm,
  rosePine,
  rosePineDawn,
  tokyoNight,
  tokyoNightLight,
  vesper,
} from './atmospheric-palettes';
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
  {
    id: 'catppuccin',
    name: 'Catppuccin',
    collection: 'atmospheric',
    dark: catppuccinMocha,
    light: catppuccinLatte,
  },
  {
    id: 'tokyo-night',
    name: 'Tokyo Night',
    collection: 'atmospheric',
    dark: tokyoNight,
    light: tokyoNightLight,
  },
  {
    id: 'rose-pine',
    name: 'Rosé Pine',
    collection: 'atmospheric',
    dark: rosePine,
    light: rosePineDawn,
  },
  { id: 'vesper', name: 'Vesper', collection: 'atmospheric', dark: vesper },
  {
    id: 'poimandres',
    name: 'Poimandres Storm',
    collection: 'atmospheric',
    dark: poimandresStorm,
  },
  {
    id: 'kanagawa',
    name: 'Kanagawa Dragon',
    collection: 'atmospheric',
    dark: kanagawaDragon,
  },
];
