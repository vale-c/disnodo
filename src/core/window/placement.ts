import { z } from 'zod';

export interface Rectangle {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface WindowPlace {
  readonly bounds: Rectangle;
  readonly maximized: boolean;
}

/** A value beyond this was not written here. */
const farthest = 1_000_000;
const coordinate = z.number().int().min(-farthest).max(farthest);
const extent = z.number().int().positive().max(farthest);
const stored = z.object({
  x: coordinate,
  y: coordinate,
  width: extent,
  height: extent,
  maximized: z.boolean(),
});

export function writePlace({ bounds, maximized }: WindowPlace): string {
  const { x, y, width, height } = bounds;
  return JSON.stringify({ x, y, width, height, maximized });
}

export function parsePlace(text: string | undefined): WindowPlace | undefined {
  if (text === undefined) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  const parsed = stored.safeParse(value);
  if (!parsed.success) return undefined;
  const { maximized, ...bounds } = parsed.data;
  return { bounds, maximized };
}

function overlap(a: Rectangle, b: Rectangle): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return width > 0 && height > 0 ? width * height : 0;
}

/** Opens whole on the display holding most of it, capped to its work area; centred on the primary when none holds any. */
export function placeOn(
  bounds: Rectangle,
  workAreas: readonly Rectangle[],
  primary: Rectangle,
): Rectangle {
  let area = primary;
  let most = 0;
  for (const candidate of workAreas) {
    const shared = overlap(bounds, candidate);
    if (shared > most) {
      most = shared;
      area = candidate;
    }
  }
  const width = Math.min(bounds.width, area.width);
  const height = Math.min(bounds.height, area.height);
  if (most === 0) {
    return {
      x: area.x + Math.floor((area.width - width) / 2),
      y: area.y + Math.floor((area.height - height) / 2),
      width,
      height,
    };
  }
  return {
    x: Math.min(Math.max(bounds.x, area.x), area.x + area.width - width),
    y: Math.min(Math.max(bounds.y, area.y), area.y + area.height - height),
    width,
    height,
  };
}
