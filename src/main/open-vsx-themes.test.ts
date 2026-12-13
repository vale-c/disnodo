import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadThemePack, searchThemes } from './open-vsx-themes';

afterEach(() => vi.unstubAllGlobals());

describe('Open VSX theme search', () => {
  it('keeps registry order and bounds the distinct color theme results', async () => {
    const fetch = vi.fn<(url: URL) => Promise<Response>>().mockResolvedValue(
      Response.json({
        extensions: [
          { namespace: 'publisher', name: 'theme', displayName: ' Best match ' },
          { namespace: 'publisher', name: 'file-icons', displayName: 'File Icons' },
          { namespace: 'Publisher', name: 'Theme', displayName: 'Duplicate' },
          { namespace: '../bad', name: 'theme' },
          { namespace: 'publisher', name: 'theme-and-icons', displayName: 'Theme & Icons' },
          ...Array.from({ length: 20 }, (_, i) => ({ namespace: 'publisher', name: `theme-${i}` })),
        ],
      }),
    );
    vi.stubGlobal('fetch', fetch);
    const packs = await searchThemes(' dark & light ');
    expect(packs).toHaveLength(16);
    expect(packs.slice(0, 3)).toEqual([
      { namespace: 'publisher', name: 'theme', title: 'Best match' },
      { namespace: 'publisher', name: 'theme-and-icons', title: 'Theme & Icons' },
      { namespace: 'publisher', name: 'theme-0', title: 'theme-0' },
    ]);
    const url = fetch.mock.calls[0]?.[0];
    expect(url?.origin).toBe('https://open-vsx.org');
    expect(url?.searchParams.get('category')).toBe('Themes');
    expect(url?.searchParams.get('query')).toBe('dark & light');
  });

  it('keeps icon URLs from the matching Open VSX package and tolerates missing icons', async () => {
    const icon = 'https://open-vsx.org/api/Publisher/theme/1.0.0/file/icon.png';
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        Response.json({
          extensions: [
            { namespace: 'publisher', name: 'theme', files: { icon } },
            { namespace: 'publisher', name: 'other', files: { icon } },
            { namespace: 'publisher', name: 'broken-metadata', files: 1 },
            {
              namespace: 'external',
              name: 'theme',
              files: { icon: 'https://example.test/icon.png' },
            },
          ],
        }),
      ),
    );
    expect(await searchThemes('theme')).toEqual([
      { namespace: 'publisher', name: 'theme', title: 'theme', iconUrl: icon },
      { namespace: 'publisher', name: 'other', title: 'other' },
      { namespace: 'publisher', name: 'broken-metadata', title: 'broken-metadata' },
      { namespace: 'external', name: 'theme', title: 'theme' },
    ]);
  });

  it('cancels a response that grows beyond the limit without a content length', async () => {
    const cancel = vi.fn();
    const chunk = new Uint8Array(256 * 1024);
    const stream = new ReadableStream({
      pull: (controller) => {
        controller.enqueue(chunk);
      },
      cancel,
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(stream)));
    await expect(searchThemes('dark')).rejects.toThrow('download size limit');
    expect(cancel).toHaveBeenCalledOnce();
  });
});

describe('Open VSX theme downloads', () => {
  const api = 'https://open-vsx.org/api/publisher/theme/';
  const download = `${api}1.0.0/file/publisher.theme-1.0.0.vsix`;
  const cdn = 'https://openvsx.eclipsecontent.org/publisher/theme/1.0.0/publisher.theme-1.0.0.vsix';
  const release = (url: string) =>
    Response.json({
      namespace: 'publisher',
      name: 'theme',
      version: '1.0.0',
      files: { download: url },
    });

  it('does not make a network request for an invalid extension identifier', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await expect(loadThemePack('publisher%2fother', 'theme')).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('takes the package URL from the latest release for the selected pack', async () => {
    const fetch = vi
      .fn<(url: URL) => Promise<Response>>()
      .mockResolvedValue(
        release('https://open-vsx.org/api/other/theme/1.0.0/file/other.theme-1.0.0.vsix'),
      );
    vi.stubGlobal('fetch', fetch);
    await expect(loadThemePack('Publisher', 'theme')).rejects.toThrow(
      'invalid theme pack download',
    );
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('follows the Open VSX redirect to Eclipse content storage', async () => {
    const fetch = vi
      .fn<(url: URL) => Promise<Response>>()
      .mockResolvedValueOnce(release(download))
      .mockResolvedValueOnce(Response.redirect(cdn))
      .mockResolvedValueOnce(new Response('broken ZIP'));
    vi.stubGlobal('fetch', fetch);
    await expect(loadThemePack('publisher', 'theme')).rejects.toThrow('could not be opened');
    expect(fetch.mock.calls.map(([url]) => url.href)).toEqual([`${api}latest`, download, cdn]);
  });

  it.each([
    'https://openvsx.eclipsecontent.org.example.com/theme.vsix',
    'http://openvsx.eclipsecontent.org/theme.vsix',
  ])('refuses redirects to %s', async (target) => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(release(download))
      .mockResolvedValueOnce(Response.redirect(target));
    vi.stubGlobal('fetch', fetch);
    await expect(loadThemePack('publisher', 'theme')).rejects.toThrow(
      'invalid theme pack download',
    );
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
