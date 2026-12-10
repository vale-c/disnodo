import { expect, it } from 'vitest';
import { originOf } from './origin';

it('tells apart custom schemes and local ports, and rejects hostless input', () => {
  expect(originOf('app://disnodo/a')).toBe('app://disnodo');
  expect(originOf('foo://disnodo/a')).not.toBe(originOf('app://disnodo/a'));
  expect(originOf('http://127.0.0.1:5174/')).not.toBe(originOf('http://127.0.0.1:5173/'));
  expect(originOf('/index.html')).toBeUndefined();
  expect(originOf('data:text/html,hi')).toBeUndefined();
});
