import { z } from 'zod';
import type { CommunityThemePack, ThemePack } from '@shared/community-themes';
import { WorkspaceError } from '../core/workspace/errors';
import { readThemePack } from './read-theme-pack';

const registry = 'https://open-vsx.org';
const contentHost = 'https://openvsx.eclipsecontent.org';
const maxDownload = 20 * 1024 * 1024;
const searchResults = 16;

export const openVsxId = z.string().regex(/^[a-z\d][a-z\d-]{0,127}$/i);
export const themeSearchQuery = z.string().max(160).trim();

const packId = z.object({ namespace: openVsxId, name: openVsxId });
const searchResult = packId.extend({
  displayName: z.string().nullish(),
  files: z.object({ icon: z.unknown() }).optional().catch(undefined),
});
const searchResponse = z.object({ extensions: z.array(z.unknown()) });
const latestRelease = packId.extend({
  version: z.string().min(1).max(128),
  files: z.object({ download: z.string().max(1024) }),
});

export async function searchThemes(query: string): Promise<readonly CommunityThemePack[]> {
  const search = themeSearchQuery.parse(query);
  if (!search) return [];
  const url = new URL('/api/-/search', registry);
  url.search = new URLSearchParams({
    category: 'Themes',
    query: search,
    size: '24',
    sortBy: 'relevance',
  }).toString();
  const signal = AbortSignal.timeout(8_000);
  const raw = await fetchJson(url, 512 * 1024, signal);
  const response = searchResponse.safeParse(raw);
  if (!response.success) throw new WorkspaceError('Open VSX returned unreadable search results.');
  const packs = new Map<string, CommunityThemePack>();
  for (const candidate of response.data.extensions) {
    const parsed = searchResult.safeParse(candidate);
    if (!parsed.success) continue;
    const { namespace, name, displayName, files } = parsed.data;
    const title =
      (displayName ?? '')
        .replace(/[\p{Cc}\p{Cf}]/gu, '')
        .trim()
        .slice(0, 100) || name;
    const iconName = /(?:^|-)icons?(?:-|$)/i.test(name) || /\bicons?\b/i.test(title);
    if (iconName && !/\b(?:colou?r themes?|themes? (?:and|[&+]) icons?)\b/i.test(title)) continue;
    const id = `${namespace}.${name}`.toLowerCase();
    if (packs.has(id)) continue;
    const iconUrl = themeIconUrl(files?.icon, namespace, name);
    packs.set(id, { namespace, name, title, ...(iconUrl && { iconUrl }) });
    if (packs.size === searchResults) break;
  }
  return [...packs.values()];
}

function themeIconUrl(raw: unknown, namespace: string, name: string): string | undefined {
  if (typeof raw !== 'string' || raw.length > 1024) return;
  const url = URL.parse(raw);
  if (url?.origin !== registry || url.username || url.password || url.search || url.hash) return;
  const prefix = `/api/${namespace}/${name}/`.toLowerCase();
  if (!url.pathname.toLowerCase().startsWith(prefix)) return;
  const file = url.pathname.slice(prefix.length);
  if (/^[^/]+\/file\/[^/]+\.(?:png|jpe?g|gif|webp|svg|ico)$/i.test(file)) return url.href;
}

export async function loadThemePack(namespace: string, name: string): Promise<ThemePack> {
  const id = packId.parse({ namespace, name });
  const path = `/api/${id.namespace}/${id.name}/`;
  const signal = AbortSignal.timeout(20_000);
  const raw = await fetchJson(new URL(`${path}latest`, registry), 256 * 1024, signal);
  const release = latestRelease.safeParse(raw);
  if (
    !release.success ||
    release.data.namespace.toLowerCase() !== namespace.toLowerCase() ||
    release.data.name.toLowerCase() !== name.toLowerCase()
  )
    throw new WorkspaceError('Open VSX returned an unreadable theme pack.');
  const { files, version } = release.data;
  const download = URL.parse(files.download);
  if (!download || !isPackageUrl(download, path) || download.origin !== registry)
    throw new WorkspaceError('Open VSX returned an invalid theme pack download.');
  const bytes = await fetchBytes(download, maxDownload, signal, (url) => isPackageUrl(url, path));
  return readThemePack(bytes, { ...id, version }, signal);
}

function isPackageUrl(url: URL, apiPath: string): boolean {
  if (url.username || url.password || url.hash || !url.pathname.endsWith('.vsix')) return false;
  return (
    url.origin === contentHost ||
    (url.origin === registry && url.pathname.toLowerCase().startsWith(apiPath.toLowerCase()))
  );
}

async function fetchJson(url: URL, limit: number, signal: AbortSignal): Promise<unknown> {
  const bytes = await fetchBytes(url, limit, signal);
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown;
  } catch {
    throw new WorkspaceError('Open VSX returned an unreadable response.');
  }
}

async function fetchBytes(
  url: URL,
  limit: number,
  signal: AbortSignal,
  allowRedirect?: (url: URL) => boolean,
): Promise<Buffer> {
  try {
    for (let redirects = 0; ; redirects++) {
      const response = await fetch(url, { signal, redirect: 'manual' });
      if (response.ok && response.body) {
        return await readResponse(
          response.body,
          Number(response.headers.get('content-length')),
          limit,
        );
      }
      await response.body?.cancel();
      const location = response.headers.get('location');
      if (location && response.status >= 300 && response.status < 400 && allowRedirect) {
        const target = URL.parse(location, url);
        if (target && redirects < 2 && allowRedirect(target)) {
          url = target;
          continue;
        }
        throw new WorkspaceError('Open VSX redirected to an invalid theme pack download.');
      }
      if (response.status === 404 && url.pathname.endsWith('/latest'))
        throw new WorkspaceError('This theme pack is no longer available on Open VSX.');
      throw new WorkspaceError('Open VSX is unavailable. Try again in a moment.');
    }
  } catch (error) {
    if (error instanceof WorkspaceError) throw error;
    if (signal.aborted) throw new WorkspaceError('Open VSX took too long to respond. Try again.');
    throw new WorkspaceError('Couldn’t reach Open VSX. Check your connection and try again.');
  }
}

async function readResponse(
  body: ReadableStream<Uint8Array>,
  advertisedSize: number,
  limit: number,
): Promise<Buffer> {
  const reader = body.getReader();
  try {
    const chunks: Uint8Array[] = [];
    let size = 0;
    if (advertisedSize <= limit) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return Buffer.concat(chunks, size);
        size += value.byteLength;
        if (size > limit) break;
        chunks.push(value);
      }
    }
    throw new WorkspaceError('The Open VSX response exceeds the download size limit.');
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}
