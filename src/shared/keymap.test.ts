import { describe, expect, it } from 'vitest';
import {
  chordFor,
  commandForKey,
  formatChord,
  slotCommand,
  slotNumbers,
  type AppCommandId,
} from './keymap';

// A record, so a new command cannot be added without being checked here.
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
  'sidebar.toggle': true,
  'preview.toggle': true,
  'preview.reload': true,
  'preview.devtools': true,
  'preview.inspect': true,
  'changes.toggle': true,
  'settings.open': true,
  'agent.new': true,
};
const commands = [...(Object.keys(application) as AppCommandId[]), ...slotNumbers.map(slotCommand)];

describe('keymap', () => {
  it('gives every bound chord to exactly one command on every platform', () => {
    for (const platform of ['darwin', 'linux', 'win32'] as const) {
      for (const command of commands) {
        const chord = chordFor(command, platform);
        if (!chord) continue;
        const press = {
          code: chord.code,
          ctrl: Boolean(chord.ctrl),
          meta: Boolean(chord.meta),
          shift: Boolean(chord.shift),
          alt: Boolean(chord.alt),
        };
        expect(commandForKey(press, platform), `${command} on ${platform}`).toBe(command);
      }
    }
  });

  it('leaves plain Ctrl+letter to the shell outside macOS', () => {
    for (const platform of ['linux', 'win32'] as const) {
      for (const command of commands) {
        const chord = chordFor(command, platform);
        if (chord?.ctrl && chord.code.startsWith('Key')) expect(chord.shift, command).toBe(true);
      }
    }
  });

  it('shows the physical settings key in shortcut hints', () => {
    expect(formatChord(chordFor('settings.open', 'darwin')!, 'darwin')).toBe('⌘,');
    expect(formatChord(chordFor('settings.open', 'linux')!, 'linux')).toBe('Ctrl+,');
  });

  it('takes a slot digit only with exactly the slot modifier, never from the numpad', () => {
    const press = (code: string, mods: { alt?: boolean; shift?: boolean; meta?: boolean }) => ({
      code,
      ctrl: false,
      meta: false,
      shift: false,
      alt: false,
      ...mods,
    });
    expect(commandForKey(press('Digit3', { alt: true }), 'linux')).toBe(slotCommand(3));
    expect(commandForKey(press('Digit3', { meta: true }), 'darwin')).toBe(slotCommand(3));
    expect(commandForKey(press('Digit3', { alt: true }), 'darwin')).toBeUndefined();
    expect(commandForKey(press('Digit3', { alt: true, shift: true }), 'linux')).toBeUndefined();
    expect(commandForKey(press('Numpad3', { alt: true }), 'linux')).toBeUndefined();
    expect(commandForKey(press('Digit3', {}), 'linux')).toBeUndefined();
  });
});
