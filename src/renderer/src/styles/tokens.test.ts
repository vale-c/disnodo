import { describe, expect, it } from 'vitest';
import css from './tokens.css?raw';
import look from './timetable.css?raw';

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

/** WCAG relative luminance of an OKLCH colour, clamped to sRGB. */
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

function ratio(one: number, other: number): number {
  const [high = 0, low = 0] = [one, other].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

function contrast(one: Oklch, other: Oklch): number {
  return ratio(luminance(one), luminance(other));
}

const light = colours(css.slice(0, darkAt));
const appearances = { light, dark: { ...light, ...colours(css.slice(darkAt)) } };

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

function declarations(source: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const [, name, value] of source.matchAll(/--([\w-]+):\s*([^;]+);/g)) {
    found.set(name!, value!.trim());
  }
  return found;
}

const colourPrefixes = ['surface-', 'border-', 'text-', 'state-', 'terminal-'];
const colourNamesOutsidePrefixes = ['focus-ring', 'shadow-popover'];

/** Colour tokens by name. `text-xs` and its siblings are sizes, so a length is not a colour. */
function colourNames(
  source: string,
  prefixes: readonly string[] = colourPrefixes,
  exact: readonly string[] = colourNamesOutsidePrefixes,
): string[] {
  return [...declarations(source)]
    .filter(
      ([name, value]) =>
        !/^[\d.]+px$/.test(value) &&
        (exact.includes(name) || prefixes.some((prefix) => name.startsWith(prefix))),
    )
    .map(([name]) => name);
}

function hexes(source: string): Record<string, number> {
  const found: Record<string, number> = {};
  for (const [, name, hex] of source.matchAll(/--(terminal-[\w-]+):\s*#([0-9a-f]{6})\b/g)) {
    const channel = (at: number) => {
      const value = parseInt(hex!.slice(at, at + 2), 16) / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    };
    found[name!] = 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
  }
  return found;
}

const lookDarkAt = look.indexOf('@media (prefers-color-scheme: dark)');
const railAt = look.indexOf("[data-surface='rail']");
const lookLight = look.slice(0, lookDarkAt);
const lookDark = look.slice(lookDarkAt, railAt);
const lookRail = look.slice(railAt, look.indexOf('}', railAt));
const graphiteLight = css.slice(0, darkAt);
const graphiteDark = css.slice(darkAt);

const lookScopes = {
  light: { ...light, ...colours(lookLight) },
  dark: { ...appearances.dark, ...colours(lookLight), ...colours(lookDark) },
  rail: colours(lookRail),
};

describe('Timetable look scope', () => {
  it('writes every rule under the look, so none reaches Graphite', () => {
    const selectors = [...look.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{/g)]
      .map(([, prelude]) => prelude!.trim())
      .filter((prelude) => !prelude.startsWith('@'))
      // A comma inside :not() separates arguments, not selectors.
      .flatMap((prelude) => prelude.split(/,(?![^()]*\))/).map((selector) => selector.trim()));
    expect(selectors.length).toBeGreaterThan(10);
    expect(
      selectors.filter((selector) => !selector.startsWith(":root[data-look='timetable']")),
    ).toEqual([]);
  });
});

describe('Timetable look colour tokens', () => {
  it('finds the three blocks the scopes are built from', () => {
    expect(lookDarkAt).toBeGreaterThan(0);
    expect(railAt).toBeGreaterThan(lookDarkAt);
    expect(Object.keys(colours(lookLight)).length).toBeGreaterThan(0);
    expect(Object.keys(colours(lookDark)).length).toBeGreaterThan(0);
    expect(Object.keys(colours(lookRail)).length).toBeGreaterThan(0);
  });

  it('finds the tokens the contrast check reads, in every scope', () => {
    for (const [scope, tokens] of Object.entries(lookScopes)) {
      const names = Object.keys(tokens);
      expect(
        names.filter((name) => name.startsWith('surface-')),
        scope,
      ).toHaveLength(5);
      expect(
        names.filter((name) => name.startsWith('text-')),
        scope,
      ).toHaveLength(4);
      expect(
        names.filter((name) => name.startsWith('state-')),
        scope,
      ).toHaveLength(4);
    }
  });

  for (const [scope, tokens] of Object.entries(lookScopes)) {
    it(`gives every text colour 4.5:1 and every state colour 3:1 on every surface, ${scope}`, () => {
      const surfaces = Object.keys(tokens).filter((name) => name.startsWith('surface-'));
      const below: string[] = [];
      for (const { prefix, need } of uses) {
        for (const [name, ink] of Object.entries(tokens)) {
          if (!name.startsWith(prefix)) continue;
          for (const surface of surfaces) {
            const measured = contrast(ink, tokens[surface]!);
            if (measured < need) {
              below.push(`${name} on ${surface}: ${measured.toFixed(2)} (needs ${need})`);
            }
          }
        }
      }
      expect(below).toEqual([]);
    });
  }

  it('gives the rail its own surface, text and state colours, so it inherits none', () => {
    const owned = new Set(colourNames(lookRail, ['surface-', 'text-', 'state-'], []));
    const wanted = colourNames(graphiteLight, ['surface-', 'text-', 'state-'], []);
    expect(wanted.filter((name) => !owned.has(name))).toEqual([]);
  });

  it('defines every colour token Graphite defines, in each appearance', () => {
    const lightOwned = new Set(colourNames(lookLight));
    expect(colourNames(graphiteLight).filter((name) => !lightOwned.has(name))).toEqual([]);
    const darkOwned = new Set(colourNames(lookDark));
    expect(colourNames(graphiteDark).filter((name) => !darkOwned.has(name))).toEqual([]);
  });

  it('reads the plate ink at 4.5:1 on the plate', () => {
    const plate = colours(lookLight);
    expect(contrast(plate['plate-ink']!, plate.plate!)).toBeGreaterThanOrEqual(4.5);
  });

  const inks = [
    'terminal-foreground',
    ...['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'].flatMap((name) => [
      `terminal-${name}`,
      `terminal-bright-${name}`,
    ]),
  ];

  for (const [appearance, graphite, timetable] of [
    ['light', hexes(graphiteLight), hexes(lookLight)],
    ['dark', { ...hexes(graphiteLight), ...hexes(graphiteDark) }, hexes(lookDark)],
  ] as const) {
    it(`keeps the terminal inks at least as readable as Graphite's, ${appearance}`, () => {
      const worse: string[] = [];
      for (const ink of inks) {
        const own = timetable[ink];
        const base = graphite[ink];
        if (own === undefined || base === undefined) {
          worse.push(`${ink}: missing`);
          continue;
        }
        const mine = ratio(own, timetable['terminal-background']!);
        const theirs = ratio(base, graphite['terminal-background']!);
        if (mine < theirs) worse.push(`${ink}: ${mine.toFixed(2)} (Graphite ${theirs.toFixed(2)})`);
      }
      expect(worse).toEqual([]);
    });
  }
});
