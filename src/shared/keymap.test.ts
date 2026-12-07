import { describe, expect, it } from 'vitest';
import {
  ariaChord,
  chordFor,
  commandForKey,
  formatChord,
  slotCommand,
  slotNumbers,
  slotOfCommand,
  type KeyPress,
} from './keymap';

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

  describe('slots', () => {
    it('puts slot n on Alt+n, and on ⌘n on macOS, by physical key', () => {
      for (const slot of slotNumbers) {
        const code = `Digit${slot}`;
        expect(commandForKey(press(code, { alt: true }), 'linux')).toBe(slotCommand(slot));
        expect(commandForKey(press(code, { alt: true }), 'win32')).toBe(slotCommand(slot));
        expect(commandForKey(press(code, { meta: true }), 'darwin')).toBe(slotCommand(slot));
        expect(slotOfCommand(slotCommand(slot))).toBe(slot);
      }
    });

    it('leaves each platform the other one’s chord', () => {
      expect(commandForKey(press('Digit3', { meta: true }), 'linux')).toBeUndefined();
      expect(commandForKey(press('Digit3', { alt: true }), 'darwin')).toBeUndefined();
    });

    it('does not take Digit0, the numpad, or a digit with other modifiers', () => {
      expect(commandForKey(press('Digit0', { alt: true }), 'linux')).toBeUndefined();
      expect(commandForKey(press('Numpad3', { alt: true }), 'linux')).toBeUndefined();
      expect(commandForKey(press('Digit3', { ctrl: true, alt: true }), 'win32')).toBeUndefined();
      expect(commandForKey(press('Digit3', { alt: true, shift: true }), 'linux')).toBeUndefined();
      expect(commandForKey(press('Digit3', { meta: true, shift: true }), 'darwin')).toBeUndefined();
      expect(commandForKey(press('Digit3'), 'linux')).toBeUndefined();
    });

    it('writes the chord for a label and for aria-keyshortcuts', () => {
      const linux = chordFor(slotCommand(3), 'linux')!;
      const mac = chordFor(slotCommand(3), 'darwin')!;
      expect(formatChord(linux, 'linux')).toBe('Alt+3');
      expect(formatChord(mac, 'darwin')).toBe('⌘3');
      expect(ariaChord(linux)).toBe('Alt+3');
      expect(ariaChord(mac)).toBe('Meta+3');
    });

    it('names no slot for an application command', () => {
      expect(slotOfCommand('palette.toggle')).toBeUndefined();
    });
  });
});
