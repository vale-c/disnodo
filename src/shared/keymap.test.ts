import { describe, expect, it } from 'vitest';
import {
  ariaChord,
  chordFor,
  commandForKey,
  formatChord,
  slotCommand,
  slotNumbers,
  slotOfCommand,
  type AppCommandId,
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

  describe('requests', () => {
    it('puts Next on Ctrl+Shift+J, or ⌘J, and Back on Ctrl+Shift+H, or ⇧⌘J', () => {
      expect(commandForKey(press('KeyJ', { ctrl: true, shift: true }), 'linux')).toBe(
        'request.next',
      );
      expect(commandForKey(press('KeyH', { ctrl: true, shift: true }), 'linux')).toBe(
        'request.back',
      );
      expect(commandForKey(press('KeyJ', { meta: true }), 'darwin')).toBe('request.next');
      expect(commandForKey(press('KeyJ', { meta: true, shift: true }), 'darwin')).toBe(
        'request.back',
      );
      expect(formatChord(chordFor('request.next', 'linux')!, 'linux')).toBe('Ctrl+Shift+J');
      expect(formatChord(chordFor('request.back', 'linux')!, 'linux')).toBe('Ctrl+Shift+H');
      expect(formatChord(chordFor('request.next', 'darwin')!, 'darwin')).toBe('⌘J');
      expect(formatChord(chordFor('request.back', 'darwin')!, 'darwin')).toBe('⇧⌘J');
    });

    it('puts Later on Ctrl+Shift+L, or ⌘L', () => {
      expect(commandForKey(press('KeyL', { ctrl: true, shift: true }), 'linux')).toBe(
        'request.later',
      );
      expect(commandForKey(press('KeyL', { meta: true }), 'darwin')).toBe('request.later');
      expect(commandForKey(press('KeyL', { meta: true }), 'linux')).toBeUndefined();
      expect(commandForKey(press('KeyL', { ctrl: true, shift: true }), 'darwin')).toBeUndefined();
      expect(formatChord(chordFor('request.later', 'linux')!, 'linux')).toBe('Ctrl+Shift+L');
      expect(formatChord(chordFor('request.later', 'darwin')!, 'darwin')).toBe('⌘L');
    });

    it('leaves each platform the other one’s chord, and ⌘H to macOS', () => {
      expect(commandForKey(press('KeyJ', { meta: true }), 'linux')).toBeUndefined();
      expect(commandForKey(press('KeyJ', { ctrl: true, shift: true }), 'darwin')).toBeUndefined();
      expect(commandForKey(press('KeyH', { meta: true }), 'darwin')).toBeUndefined();
      expect(commandForKey(press('KeyJ', { ctrl: true }), 'linux')).toBeUndefined();
    });
  });

  it('gives no two commands the same chord on any platform', () => {
    // A record, so a new command cannot be added without being listed here.
    const application: Record<AppCommandId, true> = {
      'palette.toggle': true,
      'workspace.new': true,
      'workspace.previous': true,
      'terminal.new': true,
      'terminal.close': true,
      'terminal.next': true,
      'terminal.previous': true,
      'terminal.focus': true,
      'request.next': true,
      'request.back': true,
      'request.later': true,
      'request.peek': true,
      'sidebar.toggle': true,
      'preview.toggle': true,
      'preview.reload': true,
      'preview.devtools': true,
    };
    const commands = [
      ...(Object.keys(application) as AppCommandId[]),
      ...slotNumbers.map(slotCommand),
    ];
    for (const platform of ['darwin', 'linux', 'win32'] as const) {
      const held = commands.flatMap((command) => {
        const chord = chordFor(command, platform);
        return chord ? [{ command, chord }] : [];
      });
      for (const { command, chord } of held) {
        expect(
          commandForKey(
            {
              code: chord.code,
              ctrl: Boolean(chord.ctrl),
              meta: Boolean(chord.meta),
              shift: Boolean(chord.shift),
              alt: Boolean(chord.alt),
            },
            platform,
          ),
          `${command} on ${platform}`,
        ).toBe(command);
      }
    }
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

    it('puts Later on Ctrl+Shift+L, or ⌘L', () => {
      expect(commandForKey(press('KeyL', { ctrl: true, shift: true }), 'linux')).toBe(
        'request.later',
      );
      expect(commandForKey(press('KeyL', { meta: true }), 'darwin')).toBe('request.later');
      expect(commandForKey(press('KeyL', { meta: true }), 'linux')).toBeUndefined();
      expect(commandForKey(press('KeyL', { ctrl: true, shift: true }), 'darwin')).toBeUndefined();
      expect(formatChord(chordFor('request.later', 'linux')!, 'linux')).toBe('Ctrl+Shift+L');
      expect(formatChord(chordFor('request.later', 'darwin')!, 'darwin')).toBe('⌘L');
    });

    it('leaves each platform the other one’s chord', () => {
      expect(commandForKey(press('Digit3', { meta: true }), 'linux')).toBeUndefined();
      expect(commandForKey(press('Digit3', { alt: true }), 'darwin')).toBeUndefined();
    });

    it('gives the digit no slot has to Previous workspace, with the slots’ modifier', () => {
      expect(commandForKey(press('Digit0', { alt: true }), 'linux')).toBe('workspace.previous');
      expect(commandForKey(press('Digit0', { alt: true }), 'win32')).toBe('workspace.previous');
      expect(commandForKey(press('Digit0', { meta: true }), 'darwin')).toBe('workspace.previous');
      expect(commandForKey(press('Digit0', { meta: true }), 'linux')).toBeUndefined();
      expect(commandForKey(press('Digit0', { alt: true }), 'darwin')).toBeUndefined();
      expect(slotOfCommand('workspace.previous')).toBeUndefined();
      expect(formatChord(chordFor('workspace.previous', 'linux')!, 'linux')).toBe('Alt+0');
      expect(formatChord(chordFor('workspace.previous', 'darwin')!, 'darwin')).toBe('⌘0');
    });

    it('does not take the numpad, or a digit with other modifiers', () => {
      expect(commandForKey(press('Numpad0', { alt: true }), 'linux')).toBeUndefined();
      expect(commandForKey(press('Digit0', { alt: true, shift: true }), 'linux')).toBeUndefined();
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
