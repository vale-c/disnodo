import { join, relative, resolve, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { net, protocol } from 'electron';

const scheme = 'app';
const host = 'disnodo';
export const appOrigin = `${scheme}://${host}`;

const rendererRoot = resolve(import.meta.dirname, '../renderer');

/**
 * Production content policy for the application renderer. Inline styles are
 * allowed because xterm.js injects its theme stylesheet at runtime; scripts,
 * connections and every other resource stay same-origin.
 */
const contentSecurityPolicy = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

/** Must run before the app is ready. */
export function registerAppScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme, privileges: { standard: true, secure: true, supportFetchAPI: true } },
  ]);
}

/** Resolves a request path inside the renderer bundle, or undefined if it escapes it. */
export function resolveRendererFile(root: string, pathname: string): string | undefined {
  let requested: string;
  try {
    requested = decodeURIComponent(pathname);
  } catch {
    return undefined;
  }
  const target = resolve(root, `.${requested === '/' ? '/index.html' : requested}`);
  const rel = relative(root, target);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return undefined;
  return join(root, rel);
}

/** Serves the built renderer from app://disnodo with a strict content policy. */
export function registerAppProtocol(): void {
  protocol.handle(scheme, async (request) => {
    const url = new URL(request.url);
    const file = url.host === host ? resolveRendererFile(rendererRoot, url.pathname) : undefined;
    if (!file) return new Response('Not found', { status: 404 });

    const response = await net.fetch(pathToFileURL(file).toString());
    const headers = new Headers(response.headers);
    headers.set('Content-Security-Policy', contentSecurityPolicy);
    headers.set('X-Content-Type-Options', 'nosniff');
    return new Response(response.body, { status: response.status, headers });
  });
}
