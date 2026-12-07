import type { Page } from '@playwright/test';

/** WCAG 1.4.3 for text, 1.4.11 for the shapes that carry a state. */
export const minimumRatio = { text: 4.5, glyph: 3 } as const;

export interface Measurement {
  readonly kind: 'text' | 'glyph';
  /** Where it sits and what it is, without the build's hashed class names. */
  readonly what: string;
  /** The text, or the glyph's state. */
  readonly sample: string;
  readonly ratio: number;
  readonly need: number;
  /** The ground it is painted on. */
  readonly ground: 'selected' | 'hover' | 'plain';
  readonly foreground: string;
  readonly background: string;
}

/**
 * Contrast of everything the window paints, by use: each visible piece of
 * text against the ground under it at 4.5:1, each state glyph at 3:1. The
 * terminal's screen is left out, and the preview is a native view outside
 * the page; the app owns neither.
 *
 * Computed styles come back as `oklch()` strings, so colours are painted on a
 * canvas and read back as the pixels they become, with every translucent
 * ground composited in order.
 */
export function measureContrast(page: Page): Promise<Measurement[]> {
  return page.evaluate(({ text: textMinimum, glyph: glyphMinimum }): Measurement[] => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('No canvas context');

    type Rgb = [number, number, number];
    const paint = (layers: readonly (readonly [string, number])[]): Rgb => {
      context.clearRect(0, 0, 1, 1);
      context.globalAlpha = 1;
      context.fillStyle = '#fff';
      context.fillRect(0, 0, 1, 1);
      for (const [colour, alpha] of layers) {
        context.globalAlpha = alpha;
        context.fillStyle = colour;
        context.fillRect(0, 0, 1, 1);
      }
      const [r = 0, g = 0, b = 0] = context.getImageData(0, 0, 1, 1).data;
      return [r, g, b];
    };
    const luminance = ([r, g, b]: Rgb) => {
      const channel = (value: number) => {
        const unit = value / 255;
        return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    };
    const hex = (rgb: Rgb) =>
      `#${rgb.map((value) => value.toString(16).padStart(2, '0')).join('')}`;

    const ancestors = (node: Element): Element[] => {
      const chain: Element[] = [];
      for (let at: Element | null = node; at; at = at.parentElement) chain.unshift(at);
      return chain;
    };
    const grounds = (node: Element): string[] =>
      ancestors(node)
        .map((at) => getComputedStyle(at).backgroundColor)
        .filter((colour) => colour !== 'rgba(0, 0, 0, 0)' && colour !== 'transparent');
    /** Visible: painted, not clipped away by a scrolling or hidden-overflow ancestor, and not see-through. */
    const shown = (node: Element): boolean => {
      const box = node.getBoundingClientRect();
      if (box.width < 2 || box.height < 2) return false;
      let { left, top, right, bottom } = box;
      for (const at of ancestors(node)) {
        const style = getComputedStyle(at);
        if (
          style.visibility === 'hidden' ||
          style.display === 'none' ||
          Number(style.opacity) === 0
        )
          return false;
        if (style.overflowX !== 'visible' || style.overflowY !== 'visible') {
          const clip = at.getBoundingClientRect();
          left = Math.max(left, clip.left);
          top = Math.max(top, clip.top);
          right = Math.min(right, clip.right);
          bottom = Math.min(bottom, clip.bottom);
        }
      }
      return right - left >= 2 && bottom - top >= 2;
    };
    const opacity = (node: Element) =>
      ancestors(node).reduce((product, at) => product * Number(getComputedStyle(at).opacity), 1);
    const region = (node: Element) => {
      const landmark = node.closest(
        'aside, header, footer, [role="region"], [role="dialog"], main',
      );
      const name = landmark?.getAttribute('aria-label');
      return landmark
        ? name
          ? `${landmark.tagName.toLowerCase()} "${name}"`
          : landmark.tagName.toLowerCase()
        : 'window';
    };
    const describe = (node: Element) => {
      const base =
        (node.getAttribute('class') ?? '').split(' ')[0]?.replace(/_[A-Za-z0-9-]{4,}$/, '') ?? '';
      const marks = ['data-level', 'data-source', 'data-state']
        .flatMap((name) => {
          const value = node.getAttribute(name);
          return value === null ? [] : [`[${name.slice(5)}=${value}]`];
        })
        .join('');
      return `${node.tagName.toLowerCase()}${base ? `.${base}` : ''}${marks}`;
    };
    const groundKind = (node: Element): Measurement['ground'] => {
      if (node.closest('[data-active]')) return 'selected';
      return node.closest('li, summary, button')?.matches(':hover') ? 'hover' : 'plain';
    };

    const found: Measurement[] = [];
    const measure = (
      kind: Measurement['kind'],
      node: Element,
      colour: string,
      sample: string,
      placeholder = false,
    ) => {
      const layers = grounds(node).map((ground): [string, number] => [ground, 1]);
      const back = paint(layers);
      const front = paint([...layers, [colour, opacity(node)]]);
      const [lighter = 0, darker = 0] = [luminance(front), luminance(back)].sort((a, b) => b - a);
      found.push({
        kind,
        what: `${region(node)} ${describe(node)}${placeholder ? ' placeholder' : ''}`,
        sample,
        ratio: Math.round(((lighter + 0.05) / (darker + 0.05)) * 100) / 100,
        need: kind === 'glyph' ? glyphMinimum : textMinimum,
        ground: groundKind(node),
        foreground: hex(front),
        background: hex(back),
      });
    };

    for (const node of document.body.querySelectorAll('*')) {
      if (node.closest('[data-testid="terminal"], script, style') || !shown(node)) continue;
      if (node instanceof SVGElement && node.dataset['state'] !== undefined) {
        measure('glyph', node, getComputedStyle(node).color, node.dataset['state']);
        continue;
      }
      if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) {
        const empty = node.value === '';
        if (empty && node.placeholder === '') continue;
        const style = getComputedStyle(node, empty ? '::placeholder' : null);
        measure('text', node, style.color, empty ? node.placeholder : node.value, empty);
        continue;
      }
      const own = [...node.childNodes]
        .filter((child) => child.nodeType === Node.TEXT_NODE)
        .map((child) => (child.textContent ?? '').trim())
        .filter(Boolean);
      if (own.length > 0)
        measure('text', node, getComputedStyle(node).color, own.join(' ').slice(0, 40));
    }
    return found;
  }, minimumRatio);
}
