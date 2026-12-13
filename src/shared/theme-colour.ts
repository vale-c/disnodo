export function hexColour(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(value))
    return undefined;
  const hex = value.toLowerCase();
  return hex.length < 6 ? '#' + hex.slice(1).replace(/./g, '$&$&') : hex;
}

const channelOffsets = [1, 3, 5] as const;
const channelAt = (hex: string, offset: number) =>
  Number.parseInt(hex.slice(offset, offset + 2), 16);

export function mixColour(from: string, to: string, amount: number): string {
  return (
    '#' +
    channelOffsets
      .map((offset) => {
        const first = channelAt(from, offset);
        return Math.round(first + (channelAt(to, offset) - first) * amount)
          .toString(16)
          .padStart(2, '0');
      })
      .join('')
  );
}

export function opaqueColour(hex: string, background: string): string {
  return hex.length === 9
    ? mixColour(background, hex, Number.parseInt(hex.slice(7), 16) / 255)
    : hex;
}

export function luminance(hex: string): number {
  const linear = (offset: number) => {
    const value = channelAt(hex, offset) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(1) + 0.7152 * linear(3) + 0.0722 * linear(5);
}

export function contrast(one: string, other: string): number {
  const first = luminance(one) + 0.05;
  const second = luminance(other) + 0.05;
  return Math.max(first, second) / Math.min(first, second);
}

export function readableColour(colour: string, backgrounds: readonly string[], minimum = 4.5) {
  const ratios = backgrounds.map(luminance);
  const score = (hex: string) => {
    const ink = luminance(hex) + 0.05;
    return Math.min(...ratios.map((bg) => Math.max(ink, bg + 0.05) / Math.min(ink, bg + 0.05)));
  };
  if (score(colour) >= minimum) return colour;
  const target = score('#ffffff') > score('#000000') ? '#ffffff' : '#000000';
  if (score(target) < minimum) return target;

  // Keep the authored hue, moving only as far toward the readable endpoint as needed.
  let low = 0;
  let high = 1;
  for (let step = 0; step < 9; step++) {
    const mid = (low + high) / 2;
    if (score(mixColour(colour, target, mid)) >= minimum) high = mid;
    else low = mid;
  }
  return mixColour(colour, target, high);
}
