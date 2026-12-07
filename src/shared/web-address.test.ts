import { describe, expect, it } from 'vitest';
import { webAddress } from './web-address';

describe('webAddress', () => {
  it('passes http and https addresses, as the parser reads them', () => {
    expect(webAddress('https://example.com/a?b=c#d')).toBe('https://example.com/a?b=c#d');
    expect(webAddress('http://localhost:5173')).toBe('http://localhost:5173/');
    expect(webAddress('HTTPS://Example.com')).toBe('https://example.com/');
    // What opens is what the parser read, not the text that was printed.
    expect(webAddress(' https://example.com\n')).toBe('https://example.com/');
  });

  it('passes nothing else', () => {
    for (const raw of [
      'file:///etc/passwd',
      'javascript:alert(1)',
      'vscode://file/etc/passwd',
      'mailto:someone@example.com',
      'ftp://example.com/file',
      'data:text/html,<script>1</script>',
      'ms-msdt:/id',
      'example.com',
      '/usr/bin/true',
      '',
      'https://',
      `https://example.com/${'a'.repeat(8_192)}`,
    ]) {
      expect(webAddress(raw), raw).toBeUndefined();
    }
  });
});
