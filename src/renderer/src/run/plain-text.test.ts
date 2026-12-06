import { describe, expect, it } from 'vitest';
import { plainText } from './plain-text';

describe('plainText', () => {
  it('removes colours, cursor moves and titles', () => {
    expect(plainText('\x1b[32mready\x1b[0m in \x1b[1m120\x1b[22m ms')).toBe('ready in 120 ms');
    expect(plainText('\x1b]0;vite\x07\x1b[2K\x1b[1Gdone')).toBe('done');
    expect(plainText('\x1b]8;;http://localhost:5173\x1b\\link\x1b]8;;\x1b\\')).toBe('link');
  });

  it('keeps what a redrawn line showed last', () => {
    expect(plainText('Progress 10%\rProgress 60%\rProgress 100%\ndone\n')).toBe(
      'Progress 100%\ndone\n',
    );
    expect(plainText('line one\r\nline two\r\n')).toBe('line one\nline two\n');
  });
});
