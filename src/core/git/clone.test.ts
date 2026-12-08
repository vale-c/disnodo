import { describe, expect, it } from 'vitest';
import { cloneTarget } from './clone';

describe('cloneTarget', () => {
  it('reads the ways a repository is pasted', () => {
    expect(cloneTarget('https://github.com/vale-c/disnodo')).toEqual({
      url: 'https://github.com/vale-c/disnodo',
      name: 'disnodo',
    });
    expect(cloneTarget(' https://github.com/vale-c/disnodo.git/ ')?.name).toBe('disnodo');
    expect(cloneTarget('git@github.com:vale-c/disnodo.git')).toEqual({
      url: 'git@github.com:vale-c/disnodo.git',
      name: 'disnodo',
    });
    expect(cloneTarget('vale-c/disnodo')).toEqual({
      url: 'https://github.com/vale-c/disnodo.git',
      name: 'disnodo',
    });
  });

  it('refuses what Git could take as an option or a path outside the folder', () => {
    expect(cloneTarget('--upload-pack=touch /tmp/x')).toBeUndefined();
    expect(cloneTarget('-ufoo')).toBeUndefined();
    expect(cloneTarget('https://example.com/..')).toBeUndefined();
    expect(cloneTarget('/home/me/repo')).toBeUndefined();
    expect(cloneTarget('just words')).toBeUndefined();
    expect(cloneTarget('ext::sh -c touch% /tmp/x')).toBeUndefined();
  });
});
