import { crc32, deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { themeFileLimit } from '@shared/theme-file';
import { readThemePack } from './read-theme-pack';

const release = { namespace: 'publisher', name: 'theme', version: '1.0.0' };
const dark = '{"colors":{"editor.background":"#111111"}}';
const light = '{"colors":{"editor.background":"#eeeeee"}}';

describe('VSIX color theme import', () => {
  it('inherits JSONC through sibling folders and uses contribution labels and scheme hints', async () => {
    const base = `{
      "type": "dark",
      "colors": { "editor.background": "#111111", "editor.foreground": "#eeeeee" },
      "tokenColors": [{ "scope": "string", "settings": { "foreground": "#ff0000" } }],
    }`;
    const child = `{
      // The variant should win ties against its base.
      "name": "Internal name",
      "include": "../shared/base.jsonc",
      "colors": { "editor.foreground": "#222222" },
      "tokenColors": [{ "scope": "string", "settings": { "foreground": "#00ff00" } }],
    }`;
    const result = await importPack(
      [
        { path: './themes/Néon Light.json', label: 'Neon Light', uiTheme: 'hc-light' },
        { path: './untyped.json', label: '%localizedLabel%', uiTheme: 'unknown' },
      ],
      [
        ['extension/themes/Néon Light.json', child],
        ['extension/shared/base.jsonc', base],
        ['extension/untyped.json', light],
        ['extension/inactive.js', 'This extension code is outside the importer’s input.'],
      ],
    );
    expect(result).toEqual({
      themes: [
        {
          name: 'Neon Light',
          type: 'light',
          colors: { 'editor.background': '#111111', 'editor.foreground': '#222222' },
          tokenColors: [
            { scope: 'string', settings: { foreground: '#ff0000' } },
            { scope: 'string', settings: { foreground: '#00ff00' } },
          ],
        },
        { name: 'untyped', type: 'light', colors: { 'editor.background': '#eeeeee' } },
      ],
      skipped: 0,
    });
  });

  it('keeps valid variants when other references escape, cycle, or use a symlink', async () => {
    const result = await importPack(
      [
        { path: './good.json' },
        { path: './cycle.json' },
        { path: './escape.json' },
        { path: './link.json' },
        { path: 'C:/theme.json' },
        { path: './folder\\portable.json' },
        { path: './requires-textmate.json' },
      ],
      [
        ['extension/good.json', dark],
        ['extension/cycle.json', '{"include":"./cycle.json"}'],
        ['extension/escape.json', '{"include":"../extension/good.json"}'],
        ['extension/link.json', 'good.json', 0o120777],
        ['extension/requires-textmate.json', '{"tokenColors":"./base.tmTheme"}'],
      ],
    );
    expect(result.themes.map((theme) => theme.name)).toEqual(['good']);
    expect(result.skipped).toBe(6);
  });

  it('uses the mode declared by the extension when the theme JSON disagrees', async () => {
    const result = await importPack(
      [{ path: './day.json', uiTheme: 'vs' }],
      [['extension/day.json', '{"type":"dark","colors":{"editor.background":"#e6e7ed"}}']],
    );
    expect(result.themes[0]?.type).toBe('light');
  });

  it('counts included files against the variant budget and keeps a smaller variant', async () => {
    const pad = (json: string) => `/*${'x'.repeat(Math.floor(themeFileLimit * 0.6))}*/${json}`;
    const result = await importPack(
      [{ path: './large.json' }, { path: './small.json' }],
      [
        ['extension/large.json', pad('{"include":"./base.json"}')],
        ['extension/base.json', pad(dark)],
        ['extension/small.json', light],
      ],
    );
    expect(result.themes.map((theme) => theme.name)).toEqual(['small']);
    expect(result.skipped).toBe(1);
  });

  it('caps the combined amount of theme data read from a pack', async () => {
    const result = await importPack(
      Array.from({ length: 18 }, () => ({ path: './large.json' })),
      [['extension/large.json', `/*${'x'.repeat(240 * 1024)}*/${dark}`]],
    );
    expect(result.themes).toHaveLength(17);
    expect(result.skipped).toBe(1);
  });

  it('refuses ambiguous or unportable ZIP paths', async () => {
    await expect(
      importPack(
        [{ path: './good.json' }],
        [
          ['extension/good.json', dark],
          ['extension/good.json', light],
        ],
      ),
    ).rejects.toThrow('duplicate file paths');
    await expect(
      importPack([{ path: './NUL.json' }], [['extension/NUL.json', dark]]),
    ).rejects.toThrow('invalid file path');
  });
});

type FixtureFile = readonly [name: string, text: string, unixMode?: number];

function importPack(themes: readonly unknown[], files: FixtureFile[]) {
  const packageJson = JSON.stringify({
    publisher: 'Publisher',
    name: release.name,
    version: release.version,
    contributes: { themes },
  });
  return readThemePack(
    zipFixture([['extension/package.json', packageJson], ...files]),
    release,
    AbortSignal.timeout(5_000),
  );
}

function zipFixture(files: FixtureFile[]): Buffer {
  const locals: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [name, text, mode = 0o100644] of files) {
    const filename = Buffer.from(name);
    const data = Buffer.from(text);
    const compressed = deflateRawSync(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(filename.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(0x0314, 4);
    local.copy(entry, 6, 4);
    entry.writeUInt32LE(mode * 0x10000, 38);
    entry.writeUInt32LE(offset, 42);
    locals.push(local, filename, compressed);
    directory.push(entry, filename);
    offset += local.length + filename.length + compressed.length;
  }
  const metadata = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(metadata.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, metadata, end]);
}
