import { describe, expect, it } from 'vitest';
import { themeFamilies } from './themes';
import { contrast } from './theme-colour';

/** Minimum contrast ratios. */
const needs = [
  ['fg', 7],
  ['dim', 4.5],
  ['faint', 3],
  ['accent', 3],
  ['red', 3],
  ['green', 3],
  ['yellow', 3],
] as const;

describe('theme palettes', () => {
  for (const family of themeFamilies) {
    for (const scheme of ['light', 'dark'] as const) {
      const palette = family[scheme];
      if (!palette) continue;
      it(`${family.name} ${scheme} is legible on its panels and its canvas`, () => {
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
