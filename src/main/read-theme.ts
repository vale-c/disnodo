import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { parseThemeImport, readThemeJson, themeFileLimit } from '@shared/theme-file';
import { WorkspaceError } from '../core/workspace/errors';

export async function readTheme(path: string) {
  const selected = await realpath(path);
  const root = dirname(selected);
  const seen = new Set<string>();
  let remaining = themeFileLimit;

  async function load(file: string): Promise<Record<string, unknown>> {
    if (seen.has(file)) throw new WorkspaceError('This theme has a circular include.');
    if (seen.size >= 8) throw new WorkspaceError('A theme can include up to seven JSON files.');
    seen.add(file);
    const source = await readBounded(file, remaining);
    remaining -= Buffer.byteLength(source);
    const child = readThemeJson(source);
    const include = child['include'];
    if (include === undefined) return child;
    if (
      typeof include !== 'string' ||
      isAbsolute(include) ||
      !['.json', '.jsonc'].includes(extname(include).toLowerCase())
    )
      throw new WorkspaceError('Theme includes must be relative JSON files.');
    const withinFolder = (path: string) => {
      const localPath = relative(root, path);
      if (localPath === '..' || localPath.startsWith(`..${sep}`) || isAbsolute(localPath))
        throw new WorkspaceError(
          'Keep included themes in the selected theme’s folder or its subfolders.',
        );
      return path;
    };
    const relativeFile = withinFolder(resolve(dirname(file), include));
    const base = await load(withinFolder(await realpath(relativeFile)));
    if (typeof base['tokenColors'] === 'string' || typeof child['tokenColors'] === 'string')
      throw new WorkspaceError('Inline external TextMate files before importing this theme.');
    const mergeable = (value: unknown) =>
      value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    const rules = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
    return {
      name: child['name'],
      type: child['type'] ?? base['type'],
      colors: { ...mergeable(base['colors']), ...mergeable(child['colors']) },
      tokenColors: [...rules(base['tokenColors']), ...rules(child['tokenColors'])],
    };
  }
  const name = basename(path);
  const value = await load(selected);
  return parseThemeImport(JSON.stringify(value), name);
}

async function readBounded(path: string, limit: number): Promise<string> {
  const handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > limit)
      throw new WorkspaceError('Choose regular theme files totalling no more than 256 KB.');
    const bytes = Buffer.alloc(limit + 1);
    let length = 0;
    while (length < bytes.length) {
      const { bytesRead } = await handle.read(bytes, length, bytes.length - length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length > limit) throw new WorkspaceError('Theme files exceed 256 KB.');
    return bytes.toString('utf8', 0, length);
  } finally {
    await handle.close();
  }
}
