import { ariaChord, chordFor, formatChord, type CommandId } from '@shared/keymap';

export const platform = window.disnodo.platform;

export function shortcutLabel(command: CommandId): string | undefined {
  const chord = chordFor(command, platform);
  return chord && formatChord(chord, platform);
}

export function ariaShortcut(command: CommandId): string | undefined {
  const chord = chordFor(command, platform);
  return chord && ariaChord(chord);
}
