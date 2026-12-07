import { describe, expect, it } from 'vitest';
import { webAddress } from './web-address';

describe('webAddress', () => {
  it('passes http and https addresses, as the parser reads them', () => {
    expect(webAddress('https://example.com/a?b=c#d')).toBe('https://example.com/a?b=c#d');
    expect(webAddress('http://localhost:5173')).toBe('http://localhost:5173/');
    expect(webAddress('HTTPS://Example.com')).toBe('https://example.com/');
    // What opens is what the parser read, not the text that was printed.
    expect(webAddress(' https://example.com\n')).toBe('https://example.com/');
    expect(webAddress('https://example.com\\@evil.example/')).toBe(
      'https://example.com/@evil.example/',
    );
  });

  it('leaves out a name and password, so nothing before the host can pass for it', () => {
    expect(webAddress('https://accounts.example.com@evil.example/sign-in')).toBe(
      'https://evil.example/sign-in',
    );
    expect(webAddress('http://user:secret@localhost:8080/a?b#c')).toBe(
      'http://localhost:8080/a?b#c',
    );
    // The longest host there is still opens.
    const longest = `${'a.'.repeat(120)}evil.example`;
    expect(longest).toHaveLength(252);
    expect(webAddress(`https://${longest}/`)).toBe(`https://${longest}/`);
  });

  it('gives the same address when given its own answer', () => {
    for (const raw of [
      'https://user@EXAMPLE.com/a b?c=d e#f g',
      'http://[::1]:3000',
      'https://bücher.example/straße',
    ]) {
      const once = webAddress(raw);
      expect(once).toBeDefined();
      expect(webAddress(once!)).toBe(once);
    }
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
      // A host no resolver takes, long enough to hide where it ends.
      `https://${'a.'.repeat(126)}evil.example/`,
      // Short as text, too long once escaped.
      `https://example.com/${'é'.repeat(2_000)}`,
    ]) {
      expect(webAddress(raw), raw).toBeUndefined();
    }
  });
});
