import { join, relative, resolve, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { net, protocol } from 'electron';

const scheme = 'app';
const host = 'disnodo';
export const appOrigin = `${scheme}://${host}`;

const rendererRoot = resolve(import.meta.dirname, '../renderer');

/** Inline styles only because xterm.js injects its theme stylesheet at runtime. */
const contentSecurityPolicy = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https://open-vsx.org/api/ https://openvsx.eclipsecontent.org",
  "font-src 'self'",
  "media-src 'self' blob:",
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

/** Undefined for a path that escapes the bundle. */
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
