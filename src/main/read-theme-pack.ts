import { posix } from 'node:path';
import { addAbortSignal } from 'node:stream';
import { crc32 } from 'node:zlib';
import { fromBufferPromise, type Entry, type ZipFile } from 'yauzl';
import { z } from 'zod';
import type { ThemePack } from '@shared/community-themes';
import {
  parseThemeImport,
  readThemeJson,
  themeFileLimit,
  type ColourScheme,
} from '@shared/theme-file';
import { WorkspaceError } from '../core/workspace/errors';
import { mergeThemeInclude, themeIncludeDepth } from './theme-includes';

const extensionRoot = 'extension/';
const maxEntries = 5_000;
const maxVariants = 40;
const maxThemeBytes = 4 * 1024 * 1024;
const maxPathLength = 1_024;

const contribution = z.object({
  path: z.string(),
  label: z.string().optional().catch(undefined),
  uiTheme: z.enum(['vs', 'vs-dark', 'hc-black', 'hc-light']).optional().catch(undefined),
});
const manifest = z.object({
  publisher: z.string(),
  name: z.string(),
  version: z.string(),
  contributes: z.object({ themes: z.array(z.unknown()).optional() }).optional(),
});
const typeHints: Record<NonNullable<z.output<typeof contribution>['uiTheme']>, ColourScheme> = {
  vs: 'light',
  'vs-dark': 'dark',
  'hc-black': 'dark',
  'hc-light': 'light',
};

interface PackRelease {
  readonly namespace: string;
  readonly name: string;
  readonly version: string;
}

export async function readThemePack(
  bytes: Buffer,
  release: PackRelease,
  signal: AbortSignal,
): Promise<ThemePack> {
  try {
    const zip = await fromBufferPromise(bytes, { autoClose: false, strictFileNames: true });
    try {
      return await readContributions(zip, release, signal);
    } finally {
      zip.close();
    }
  } catch (error) {
    if (signal.aborted)
      throw new WorkspaceError('The theme pack took too long to load. Try again.');
    if (error instanceof WorkspaceError) throw error;
    throw new WorkspaceError('This theme pack could not be opened.');
  }
}

async function readContributions(
  zip: ZipFile,
  release: PackRelease,
  signal: AbortSignal,
): Promise<ThemePack> {
  if (zip.entryCount > maxEntries)
    throw new WorkspaceError('This theme pack contains too many files.');
  const entries = new Map<string, Entry>();
  for await (const entry of zip.eachEntry()) {
    signal.throwIfAborted();
    const name = entry.fileName.replace(/\/$/, '');
    if (name.length > maxPathLength || !name.split('/').every(isPortableSegment))
      throw new WorkspaceError('This theme pack contains an invalid file path.');
    if (!name.startsWith(extensionRoot)) continue;
    const path = name.slice(extensionRoot.length);
    if (entries.has(path))
      throw new WorkspaceError('This theme pack contains duplicate file paths.');
    entries.set(path, entry);
  }
  const metadata = manifest.safeParse(
    readThemeJson(await readZipText(zip, entries.get('package.json'), themeFileLimit, signal)),
  );
  if (
    !metadata.success ||
    metadata.data.publisher.toLowerCase() !== release.namespace.toLowerCase() ||
    metadata.data.name.toLowerCase() !== release.name.toLowerCase() ||
    metadata.data.version !== release.version
  )
    throw new WorkspaceError('This theme pack does not match the selected Open VSX release.');
  const variants = metadata.data.contributes?.themes ?? [];
  if (!variants.length) throw new WorkspaceError('This pack does not contain any color themes.');

  const themes = [];
  let firstError: unknown;
  let packRemaining = maxThemeBytes;
  for (const raw of variants.slice(0, maxVariants)) {
    signal.throwIfAborted();
    const parsed = contribution.safeParse(raw);
    if (!parsed.success) continue;
    const { path, label, uiTheme } = parsed.data;
    try {
      const file = resolveThemePath('', path);
      const seen = new Set<string>();
      let variantRemaining = themeFileLimit;
      const load = async (file: string): Promise<Record<string, unknown>> => {
        if (seen.has(file)) throw new WorkspaceError('This theme has a circular include.');
        if (seen.size >= themeIncludeDepth)
          throw new WorkspaceError('A theme can include up to seven JSON files.');
        seen.add(file);
        const entry = entries.get(file);
        const limit = Math.min(variantRemaining, packRemaining);
        if (entry && entry.uncompressedSize <= limit) {
          variantRemaining -= entry.uncompressedSize;
          packRemaining -= entry.uncompressedSize;
        }
        const theme = readThemeJson(await readZipText(zip, entry, limit, signal));
        if (seen.size === 1 && uiTheme) theme['type'] = typeHints[uiTheme];
        if (typeof theme['tokenColors'] === 'string')
          throw new WorkspaceError(
            'This theme uses an external TextMate file. Import a JSON theme with its token colors inlined.',
          );
        const include = theme['include'];
        if (include === undefined) return theme;
        if (typeof include !== 'string')
          throw new WorkspaceError('Theme includes must be relative JSON files.');
        const base = await load(resolveThemePath(posix.dirname(file), include));
        return mergeThemeInclude(base, theme);
      };
      const loaded = await load(file);
      if (label?.trim() && !/^%[^%]+%$/.test(label.trim())) loaded['name'] = label;
      themes.push(parseThemeImport(JSON.stringify(loaded), posix.basename(file)));
    } catch (error) {
      firstError ??= error;
    }
  }
  signal.throwIfAborted();
  if (!themes.length)
    throw new WorkspaceError(
      firstError instanceof WorkspaceError
        ? firstError.message
        : 'This pack has no compatible color themes.',
    );
  return { themes, skipped: variants.length - themes.length };
}

function isPortableSegment(segment: string): boolean {
  return (
    !!segment &&
    !/[\\:<>|?*"\p{Cc}\p{Cf}\uFFFD]/u.test(segment) &&
    !/[. ]$/.test(segment) &&
    !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(segment)
  );
}

function resolveThemePath(folder: string, path: string): string {
  if (path.length > maxPathLength || !/\.jsonc?$/i.test(path) || path.startsWith('/'))
    throw new WorkspaceError('Theme paths must point to relative JSON or JSONC files in the pack.');
  const parts = folder && folder !== '.' ? folder.split('/') : [];
  for (const segment of path.split('/')) {
    if (segment === '.') continue;
    if (segment === '..' && parts.length) {
      parts.pop();
      continue;
    }
    if (!isPortableSegment(segment))
      throw new WorkspaceError(
        'Theme paths must stay inside the extension and use portable file names.',
      );
    parts.push(segment);
  }
  return parts.join('/');
}

async function readZipText(
  zip: ZipFile,
  entry: Entry | undefined,
  limit: number,
  signal: AbortSignal,
): Promise<string> {
  const kind = entry && (entry.externalFileAttributes >>> 16) & 0o170000;
  if (
    !entry ||
    entry.fileName.endsWith('/') ||
    entry.externalFileAttributes & 0x10 ||
    (kind !== 0 && kind !== 0o100000)
  )
    throw new WorkspaceError('The pack must reference a regular JSON file.');
  if (entry.uncompressedSize > limit)
    throw new WorkspaceError('This theme pack exceeds the theme file size limit.');
  const stream = addAbortSignal(signal, await zip.openReadStreamPromise(entry));
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit)
      throw new WorkspaceError('This theme pack exceeds the theme file size limit.');
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks, size);
  if (crc32(bytes) !== entry.crc32)
    throw new WorkspaceError('This theme pack contains a damaged file.');
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}
