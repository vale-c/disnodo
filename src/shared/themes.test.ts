import { describe, expect, it } from 'vitest';
import { themeFamilies, type Palette } from './themes';

function luminance(hex: string): number {
  const channel = (offset: number) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function contrast(one: string, other: string): number {
  const [high = 0, low = 0] = [luminance(one), luminance(other)].sort((a, b) => b - a);
  return (high + 0.05) / (low + 0.05);
}

/** What each colour must reach against the surfaces it is drawn on. */
const needs: readonly [keyof Palette, number][] = [
  ['fg', 7],
  ['dim', 4.5],
  ['faint', 3],
  ['accent', 3],
  ['red', 3],
  ['green', 3],
  ['yellow', 3],
];

describe('theme palettes', () => {
  for (const family of themeFamilies) {
    for (const scheme of ['light', 'dark'] as const) {
      it(`${family.name} ${scheme} is legible on its panels and its canvas`, () => {
        const palette: Palette = family[scheme];
        const short = needs
          .flatMap(([key, need]) =>
            (['surface', 'bg'] as const).map((on) => ({
              key,
              on,
              need,
              got: Math.round(contrast(palette[key], palette[on]) * 100) / 100,
            })),
          )
          .filter(({ got, need }) => got < need);
        expect(short).toEqual([]);
      });
    }
  }
});
