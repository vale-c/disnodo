import { z } from 'zod';

export interface Rectangle {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The window as it was last seen: its bounds while not maximized, and whether it was. */
export interface WindowPlace {
  readonly bounds: Rectangle;
  readonly maximized: boolean;
}

/** No display is this far from another, or this large. A value beyond it was not written here. */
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

/** What `writePlace` wrote. Anything else is no place, and the window opens as on a first run. */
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

/**
 * Where a window with those bounds opens on the displays there are now. It opens whole on the
 * display that held most of it, no larger than that display's work area. When none holds any
 * of it, the display it was on is gone, and it opens in the middle of the primary one.
 */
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
