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
}

/** Placement of the native preview view, in window coordinates (CSS pixels). */
export interface PreviewBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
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
