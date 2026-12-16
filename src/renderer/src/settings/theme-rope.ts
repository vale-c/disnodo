/** The new-task artwork's rope in small, in dots. It is the same on every card, so it is drawn once. */
export const ropeSize = { width: 160, height: 20 } as const;

const strands = 5;
const front = 1;
// Half a strand's thickness, in the rope and once loose.
const twisted = 1.9;
const thread = 1.25;
// The rope comes apart over the right end, which is the part every card shows.
const loosensAt = 98;
const looseAt = 138;

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smoothstep = (from: number, to: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/** The 8 × 8 ordered dither of ambient-shader.ts. */
function threshold(x: number, y: number): number {
  let value = 0;
  for (let i = 0; i < 3; i++)
    value |= (((((x ^ y) >> i) & 1) << 1) | ((y >> i) & 1)) << (4 - 2 * i);
  return (value + 0.5) / 64;
}

/** Where a strand crosses a column: its height, and its depth from -1 (back) to 1. */
function strand(
  i: number,
  x: number,
): {
  readonly y: number;
  readonly z: number;
  readonly radius: number;
} {
  const loose = smoothstep(loosensAt + i * 2, looseAt + i * 2, x);
  const twist = (i / strands) * Math.PI * 2 + x / (twisted * 1.9);
  const middle = ropeSize.height / 2;
  const apart = middle + (i - (strands - 1) / 2) * 3.4 + Math.sin(x / 13 + i * 1.3) * 0.8;
  return {
    y: mix(middle + Math.sin(twist) * twisted * 1.5, apart, loose),
    z: mix(Math.cos(twist), i === front ? 1 : 0.6, loose),
    radius: mix(twisted, thread, loose),
  };
}

function draw(): readonly string[] {
  const dots = Array.from({ length: strands }, (): string[] => []);
  for (let x = 0; x < ropeSize.width; x++) {
    const crossing = dots.map((_, i) => {
      const here = strand(i, x);
      return { ...here, slope: strand(i, x + 1).y - here.y };
    });
    for (let y = 0; y < ropeSize.height; y++) {
      let nearest = -Infinity;
      let top: number | undefined;
      let level = 0;
      crossing.forEach((here, i) => {
        const across = (y + 0.5 - here.y) / Math.hypot(1, here.slope) / here.radius;
        if (Math.abs(across) >= 1 || here.z <= nearest) return;
        nearest = here.z;
        top = i;
        // Lit from above. Strands behind are darker.
        const lit = Math.max(0, Math.sqrt(1 - across * across) * 0.75 - across * 0.55);
        level = (0.45 + 0.8 * lit) * mix(0.6, 1, here.z * 0.5 + 0.5);
      });
      if (top !== undefined && level > threshold(x & 7, y & 7))
        dots[top]?.push(`M${x} ${y}h1v1h-1z`);
    }
  }
  return dots.map((path) => path.join(''));
}

/** One path for each strand. The second lies in front. */
export const ropeStrands = draw();
