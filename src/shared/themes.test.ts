import { describe, expect, it } from 'vitest';
import { themeFamilies } from './themes';
import { diffBackgrounds } from './resolve-theme';
import { contrast, mixColour } from './theme-colour';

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

  for (const { name, bundledModes, ...palettes } of themeFamilies) {
    for (const scheme of bundledModes) {
      it(`${name} ${scheme} keeps syntax and terminal colours readable`, () => {
        const palette = palettes[scheme]!;
        const diff = diffBackgrounds(palette);
        const activeLine = mixColour(palette.surface, palette.fg, 0.04);
        expect(palette.syntaxColours).toBeDefined();
        for (const [role, colour] of Object.entries(palette.syntaxColours ?? {})) {
          for (const bg of [palette.surface, activeLine, palette.bg, diff.added, diff.removed]) {
            expect.soft(contrast(colour, bg), `${role} on ${bg}`).toBeGreaterThanOrEqual(4.5);
          }
        }
        for (const role of [
          'accent',
          'red',
          'green',
          'yellow',
          'blue',
          'magenta',
          'cyan',
        ] as const) {
          expect(contrast(palette[role], palette.bg), role).toBeGreaterThanOrEqual(4.5);
        }
        expect(contrast(palette.accent, palette.surface)).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});
