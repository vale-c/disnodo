import type { ThemeFile } from './theme-file';

export interface CommunityThemePack {
  readonly namespace: string;
  readonly name: string;
  readonly title: string;
  readonly iconUrl?: string;
}

export interface ThemePack {
  readonly themes: readonly ThemeFile[];
  readonly skipped: number;
}
