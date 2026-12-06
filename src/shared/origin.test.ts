import { describe, expect, it } from 'vitest';
import { originOf } from './origin';

describe('originOf', () => {
  it('distinguishes custom schemes that WHATWG reports as opaque', () => {
    expect(originOf('app://disnodo/index.html')).toBe('app://disnodo');
    expect(originOf('foo://disnodo/index.html')).toBe('foo://disnodo');
    expect(originOf('app://disnodo/a')).toBe(originOf('app://disnodo/b'));
  });

  it('keeps ports, so different local services are different origins', () => {
    expect(originOf('http://127.0.0.1:5173/')).toBe('http://127.0.0.1:5173');
    expect(originOf('http://127.0.0.1:5174/')).not.toBe(originOf('http://127.0.0.1:5173/'));
  });

  it('rejects relative and hostless input', () => {
    expect(originOf('/index.html')).toBeUndefined();
    expect(originOf('data:text/html,hi')).toBeUndefined();
    expect(originOf('not a url')).toBeUndefined();
  });
});
