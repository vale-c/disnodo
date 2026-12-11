import { expect, it } from 'vitest';
import { localAddress, previewErrorLimit, recordError } from './preview';

it('reads a typed address as a local URL, and refuses anything that is not local', () => {
  expect(localAddress('5173')).toBe('http://localhost:5173/');
  expect(localAddress(' localhost:3000/settings?tab=1 ')).toBe(
    'http://localhost:3000/settings?tab=1',
  );
  expect(localAddress('127.0.0.1:8080')).toBe('http://127.0.0.1:8080/');
  expect(localAddress('https://localhost:8443')).toBe('https://localhost:8443/');
  expect(localAddress('[::1]:4000')).toBe('http://[::1]:4000/');
  for (const refused of [
    '',
    'example.com',
    'https://example.com',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'localhost.evil.com:80',
  ]) {
    expect(localAddress(refused)).toBeUndefined();
  }
});

it('counts a repeated error once and keeps only the latest errors', () => {
  const boom = { message: 'Uncaught Error: boom', source: 'http://localhost:5173/src/main.ts:3' };
  let errors = recordError(recordError([], boom), boom);
  expect(errors).toEqual([{ ...boom, count: 2 }]);
  for (let index = 0; index < previewErrorLimit; index++) {
    errors = recordError(errors, { message: `error ${index}`, source: null });
  }
  expect(errors).toHaveLength(previewErrorLimit);
  expect(errors[0]?.message).toBe('error 0');
});
