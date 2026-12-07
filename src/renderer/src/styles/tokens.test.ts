import { describe, expect, it } from 'vitest';
import css from './tokens.css?raw';

type Oklch = readonly [lightness: number, chroma: number, hue: number];

const darkAt = css.indexOf('@media (prefers-color-scheme: dark)');

function colours(source: string): Record<string, Oklch> {
  const found: Record<string, Oklch> = {};
  for (const [, name, l, c, h] of source.matchAll(
    /--([\w-]+):\s*oklch\(([\d.]+)\s+([\d.]+)\s+([\d.]+)\)/g,
  )) {
    found[name!] = [Number(l), Number(c), Number(h)];
  }
  return found;
}

/** Relative luminance of an OKLCH colour, through OKLab and linear sRGB, clamped to the sRGB gamut. */
function luminance([lightness, chroma, hue]: Oklch): number {
  const a = chroma * Math.cos((hue * Math.PI) / 180);
  const b = chroma * Math.sin((hue * Math.PI) / 180);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const clamp = (value: number) => Math.min(1, Math.max(0, value));
  const red = clamp(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s);
  const green = clamp(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s);
  const blue = clamp(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s);
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(one: Oklch, other: Oklch): number {
  const [high = 0, low = 0] = [luminance(one), luminance(other)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

const light = colours(css.slice(0, darkAt));
// The dark block overrides the light one and inherits what it does not name.
const appearances = { light, dark: { ...light, ...colours(css.slice(darkAt)) } };

/** Text is read, so it needs 4.5:1. A state colour is a drawn glyph, so it needs 3:1. */
const uses = [
  { prefix: 'text-', need: 4.5 },
  { prefix: 'state-', need: 3 },
] as const;

describe('colour tokens', () => {
  it('finds the tokens the contrast check reads', () => {
    for (const tokens of Object.values(appearances)) {
      const names = Object.keys(tokens);
      expect(names.filter((name) => name.startsWith('surface-'))).toHaveLength(5);
      expect(names.filter((name) => name.startsWith('text-'))).toEqual(
        expect.arrayContaining(['text-primary', 'text-secondary', 'text-tertiary']),
      );
      expect(names.filter((name) => name.startsWith('state-'))).toHaveLength(4);
    }
  });

  for (const [appearance, tokens] of Object.entries(appearances)) {
    it(`gives every text colour 4.5:1 and every state colour 3:1 on every surface, ${appearance}`, () => {
      const surfaces = Object.keys(tokens).filter((name) => name.startsWith('surface-'));
      const below: string[] = [];
      for (const { prefix, need } of uses) {
        for (const [name, ink] of Object.entries(tokens)) {
          if (!name.startsWith(prefix)) continue;
          for (const surface of surfaces) {
            const ratio = contrast(ink, tokens[surface]!);
            if (ratio < need) {
              below.push(`${name} on ${surface}: ${ratio.toFixed(2)} (needs ${need})`);
            }
          }
        }
      }
      expect(below).toEqual([]);
    });
  }
});
