import { describe, expect, it } from 'vitest';
import { parsePlace, placeOn, writePlace, type Rectangle } from './placement';

const laptop: Rectangle = { x: 0, y: 0, width: 1600, height: 1000 };
/** To the right of the laptop, and taller, with a panel across its top. */
const external: Rectangle = { x: 1600, y: 32, width: 2560, height: 1408 };

describe('placeOn', () => {
  it('leaves a window where it was while a display holds all of it', () => {
    const bounds = { x: 120, y: 70, width: 1360, height: 860 };
    expect(placeOn(bounds, [laptop, external], laptop)).toEqual(bounds);
    const onExternal = { x: 2000, y: 200, width: 1800, height: 1100 };
    expect(placeOn(onExternal, [laptop, external], laptop)).toEqual(onExternal);
  });

  it('opens in the middle of the primary display when its own display is gone', () => {
    const onExternal = { x: 2000, y: 200, width: 1200, height: 800 };
    expect(placeOn(onExternal, [laptop], laptop)).toEqual({
      x: 200,
      y: 100,
      width: 1200,
      height: 800,
    });
  });

  it('is no larger than the display it opens on', () => {
    const large = { x: 1700, y: 100, width: 2400, height: 1300 };
    expect(placeOn(large, [laptop], laptop)).toEqual(laptop);
    const tall = { x: 100, y: -40, width: 1000, height: 1200 };
    expect(placeOn(tall, [laptop], laptop)).toEqual({ x: 100, y: 0, width: 1000, height: 1000 });
  });

  it('opens whole on the display that held most of it', () => {
    const mostlyLaptop = { x: 900, y: 100, width: 1000, height: 700 };
    expect(placeOn(mostlyLaptop, [laptop, external], laptop)).toEqual({
      x: 600,
      y: 100,
      width: 1000,
      height: 700,
    });
    const mostlyExternal = { x: 1300, y: 100, width: 1000, height: 700 };
    expect(placeOn(mostlyExternal, [laptop, external], laptop)).toEqual({
      x: 1600,
      y: 100,
      width: 1000,
      height: 700,
    });
  });

  it('pulls in a window that hangs past an edge', () => {
    const past = { x: 1200, y: 600, width: 800, height: 600 };
    expect(placeOn(past, [laptop], laptop)).toEqual({ x: 800, y: 400, width: 800, height: 600 });
    const before = { x: -300, y: -100, width: 800, height: 600 };
    expect(placeOn(before, [laptop], laptop)).toEqual({ x: 0, y: 0, width: 800, height: 600 });
  });

  it('uses the primary display when no display is listed', () => {
    const bounds = { x: 5000, y: 5000, width: 800, height: 600 };
    expect(placeOn(bounds, [], laptop)).toEqual({ x: 400, y: 200, width: 800, height: 600 });
  });
});

describe('a stored place', () => {
  it('reads back as it was written', () => {
    const place = { bounds: { x: -1200, y: 40, width: 1000, height: 700 }, maximized: true };
    expect(parsePlace(writePlace(place))).toEqual(place);
  });

  it('is no place when nothing was stored, or when what was stored is not one', () => {
    const whole = { x: 0, y: 0, width: 1000, height: 700, maximized: false };
    for (const text of [
      undefined,
      '',
      'not json',
      'null',
      '[]',
      JSON.stringify({ ...whole, width: 0 }),
      JSON.stringify({ ...whole, height: -700 }),
      JSON.stringify({ ...whole, x: 0.5 }),
      JSON.stringify({ ...whole, y: 1e9 }),
      JSON.stringify({ ...whole, maximized: 'yes' }),
      JSON.stringify({ x: 0, y: 0, width: 1000, maximized: false }),
      '{"x":null,"y":0,"width":1000,"height":700,"maximized":false}',
    ]) {
      expect(parsePlace(text), String(text)).toBeUndefined();
    }
  });
});
