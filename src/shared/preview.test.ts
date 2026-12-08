import { expect, it } from 'vitest';
import {
  formatPreviewErrors,
  frameViewport,
  localAddress,
  previewErrorLimit,
  recordError,
} from './preview';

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

it('centres a narrow viewport and scales a wide one down to fit', () => {
  const area = { x: 100, y: 40, width: 600, height: 800 };
  expect(frameViewport(area, 'fit')).toEqual({
    bounds: { ...area, zoom: 1 },
    width: 600,
    height: 800,
  });
  expect(frameViewport(area, 'mobile')).toEqual({
    bounds: { x: 205, y: 40, width: 390, height: 800, zoom: 1 },
    width: 390,
    height: 800,
  });
  expect(frameViewport(area, 'desktop')).toEqual({
    bounds: { ...area, zoom: 600 / 1280 },
    width: 1280,
    height: 1707,
  });
  // Past Chromium's smallest zoom the page lays out narrower than asked, and says so.
  expect(frameViewport({ ...area, width: 200 }, 'desktop').width).toBe(800);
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
  expect(recordError([], { message: 'x'.repeat(5_000), source: null })[0]?.message.length).toBe(
    2_001,
  );
});

it('tells the agent the page, each error, where it came from and how often', () => {
  expect(
    formatPreviewErrors('http://localhost:5173/settings', [
      {
        message: 'Uncaught TypeError: x is undefined',
        source: 'http://localhost:5173/src/App.tsx:12',
        count: 3,
      },
      { message: 'Failed to load resource', source: null, count: 1 },
    ]),
  ).toBe(
    'The preview of http://localhost:5173/settings reports these errors. Please find the cause and fix it:\n\n' +
      '- Uncaught TypeError: x is undefined\n  (/src/App.tsx:12, 3×)\n' +
      '- Failed to load resource',
  );
});
