import { describe, expect, it } from 'vitest';
import { chordFor, commandForKey, formatChord, type KeyPress } from './keymap';

const press = (code: string, mods: Partial<Omit<KeyPress, 'code'>> = {}): KeyPress => ({
  code,
  ctrl: false,
  meta: false,
  shift: false,
  alt: false,
  ...mods,
});

describe('keymap', () => {
  it('leaves plain Ctrl chords to the shell outside macOS', () => {
    // Ctrl+R (reverse search), Ctrl+W (delete word), Ctrl+T, Ctrl+B, Ctrl+P.
    for (const code of ['KeyR', 'KeyW', 'KeyT', 'KeyB', 'KeyP', 'KeyK']) {
      expect(commandForKey(press(code, { ctrl: true }), 'linux')).toBeUndefined();
    }
  });

  it('matches application chords per platform', () => {
    expect(commandForKey(press('KeyP', { ctrl: true, shift: true }), 'linux')).toBe(
      'palette.toggle',
    );
    expect(commandForKey(press('KeyK', { meta: true }), 'darwin')).toBe('palette.toggle');
    expect(commandForKey(press('KeyK', { meta: true }), 'linux')).toBeUndefined();
    expect(commandForKey(press('Tab', { ctrl: true, shift: true }), 'darwin')).toBe(
      'terminal.previous',
    );
  });

  it('formats chords the way each platform writes them', () => {
    expect(formatChord(chordFor('palette.toggle', 'darwin')!, 'darwin')).toBe('⌘K');
    expect(formatChord(chordFor('palette.toggle', 'linux')!, 'linux')).toBe('Ctrl+Shift+P');
    expect(formatChord(chordFor('terminal.focus', 'linux')!, 'linux')).toBe('Ctrl+`');
  });
});
