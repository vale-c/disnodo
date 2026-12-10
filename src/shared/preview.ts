import type { InspectState } from './inspect';
import { originOf } from './origin';

export interface PreviewState {
  /** Null when no service is running. */
  readonly target: string | null;
  /** Differs from `target` after in-app navigation. */
  readonly url: string | null;
  readonly title: string;
  readonly loading: boolean;
  readonly error: string | null;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  /** Oldest first. */
  readonly errors: readonly PreviewError[];
  readonly inspect: InspectState;
}

export interface PreviewError {
  readonly message: string;
  /** Such as `http://localhost:5173/src/App.tsx:12`. */
  readonly source: string | null;
  readonly count: number;
}

export const previewErrorLimit = 50;
const messageLimit = 2_000;
const sourceLimit = 500;

/** A repeat is counted, not listed again. */
export function recordError(
  errors: readonly PreviewError[],
  error: { readonly message: string; readonly source: string | null },
): readonly PreviewError[] {
  const message = clip(plainText(error.message), messageLimit);
  const source = error.source === null ? null : clip(plainText(error.source), sourceLimit);
  const index = errors.findIndex((each) => each.message === message && each.source === source);
  const repeated = errors[index];
  if (repeated) return errors.with(index, { ...repeated, count: repeated.count + 1 });
  return [...errors, { message, source, count: 1 }].slice(-previewErrorLimit);
}

/** The page controls this text. */
function plainText(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
}

function clip(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

export function formatPreviewErrors(url: string, errors: readonly PreviewError[]): string {
  const origin = originOf(url);
  const items = errors.map((error) => {
    const source =
      error.source && origin && error.source.startsWith(origin)
        ? error.source.slice(origin.length) || '/'
        : error.source;
    const details = [source, error.count > 1 ? `${error.count}×` : null].filter(Boolean);
    const text = error.message.trim().replace(/\n/g, '\n  ');
    return `- ${text}${details.length > 0 ? `\n  (${details.join(', ')})` : ''}`;
  });
  return `The preview of ${url} reports these errors. Please find the cause and fix it:\n\n${items.join('\n')}`;
}

/** Window coordinates in CSS pixels. */
export interface PreviewBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** 1 is actual size. */
  readonly zoom: number;
}

export type Viewport = 'fit' | 'mobile' | 'tablet' | 'desktop';
export const viewports: readonly Viewport[] = ['fit', 'mobile', 'tablet', 'desktop'];
export const viewportWidths: Record<Exclude<Viewport, 'fit'>, number> = {
  mobile: 390,
  tablet: 768,
  desktop: 1280,
};

/** Chromium scales a page no further down than this. */
export const minimumZoom = 0.25;

export interface ViewportFrame {
  readonly bounds: PreviewBounds;
  /** The page's layout size. */
  readonly width: number;
  readonly height: number;
}

/** A viewport wider than `area` is scaled down to show whole. */
export function frameViewport(
  area: Omit<PreviewBounds, 'zoom'>,
  viewport: Viewport,
): ViewportFrame {
  const wanted = viewport === 'fit' ? area.width : viewportWidths[viewport];
  if (wanted <= area.width) {
    const x = area.x + Math.floor((area.width - wanted) / 2);
    return {
      bounds: { x, y: area.y, width: wanted, height: area.height, zoom: 1 },
      width: Math.round(wanted),
      height: Math.round(area.height),
    };
  }
  // Whole pixels, as the view is placed.
  const zoom = Math.max(minimumZoom, Math.floor(area.width) / wanted);
  return {
    bounds: { ...area, zoom },
    width: Math.round(area.width / zoom),
    height: Math.round(area.height / zoom),
  };
}

const loopbackHosts = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Only http or https on a loopback host. */
export function isPreviewableUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      loopbackHosts.has(parsed.hostname)
    );
  } catch {
    return false;
  }
}

/** Takes `5173`, `localhost:5173/settings` or a full URL; undefined for anything not previewable. */
export function localAddress(typed: string): string | undefined {
  const text = typed.trim();
  if (!text) return undefined;
  const candidate = /^\d{1,5}$/.test(text)
    ? `http://localhost:${text}/`
    : /^[a-z][a-z\d+.-]*:\/\//i.test(text)
      ? text
      : `http://${text}`;
  return isPreviewableUrl(candidate) ? new URL(candidate).href : undefined;
}
