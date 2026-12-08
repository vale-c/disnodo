import type { InspectState } from './inspect';
import { originOf } from './origin';

export interface PreviewState {
  /** The service the preview should show, or null when none is running. */
  readonly target: string | null;
  /** The page currently loaded, which may differ from the target after in-app navigation. */
  readonly url: string | null;
  readonly title: string;
  readonly loading: boolean;
  /** Why the last load failed, if it did. */
  readonly error: string | null;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  /** What went wrong in the page since it last loaded, oldest first. */
  readonly errors: readonly PreviewError[];
  /** Picking an element in the page to tell the agent about. */
  readonly inspect: InspectState;
}

/** A console error, uncaught exception or failed load in the previewed page. */
export interface PreviewError {
  readonly message: string;
  /** Where it came from, such as `http://localhost:5173/src/App.tsx:12`, when known. */
  readonly source: string | null;
  /** How many times it happened. */
  readonly count: number;
}

/** The page's errors kept at most: the oldest give way to new ones. */
export const previewErrorLimit = 50;
const messageLimit = 2_000;
const sourceLimit = 500;

/** `errors` with one more occurrence of `error`: a repeat is counted, not listed again. */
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

/** A page controls this text; it reaches the screen and the agent without control characters. */
function plainText(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
}

function clip(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

/** The errors as a message to the workspace's agent: what page, what failed, where, how often. */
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

/** Placement of the native preview view, in window coordinates (CSS pixels). */
export interface PreviewBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** How far the page is scaled down to show a viewport wider than the view; 1 is actual size. */
  readonly zoom: number;
}

/** The width the page is laid out at: the pane's own, or a device's. */
export type Viewport = 'fit' | 'mobile' | 'tablet' | 'desktop';
export const viewports: readonly Viewport[] = ['fit', 'mobile', 'tablet', 'desktop'];
export const viewportWidths: Record<Exclude<Viewport, 'fit'>, number> = {
  mobile: 390,
  tablet: 768,
  desktop: 1280,
};

/** Chromium scales a page no further down than this. */
export const minimumZoom = 0.25;

/** Where the page goes in the preview area, and the size it is laid out at. */
export interface ViewportFrame {
  readonly bounds: PreviewBounds;
  /** The page's layout size in CSS pixels. */
  readonly width: number;
  readonly height: number;
}

/**
 * Places `viewport` in `area`. A viewport narrower than the area is centred at actual size; a
 * wider one fills the area with the page scaled down, so it shows whole rather than clipped.
 */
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
  // Whole pixels, as the view is placed: the page then gets the full width asked for.
  const zoom = Math.max(minimumZoom, Math.floor(area.width) / wanted);
  return {
    bounds: { ...area, zoom },
    width: Math.round(area.width / zoom),
    height: Math.round(area.height / zoom),
  };
}

const loopbackHosts = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Previews show local development services only: http or https on a loopback host. */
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

/**
 * The address the developer typed, as a full local URL: `5173`, `localhost:5173/settings` and
 * `http://127.0.0.1:8080` all work. Undefined for anything the preview may not load.
 */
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
