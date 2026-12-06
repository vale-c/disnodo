import { chordFor, formatChord, type CommandId } from '@shared/keymap';

export const platform = window.disnodo.platform;

/** The shortcut for a command as this platform writes it, if it has one. */
export function shortcutLabel(command: CommandId): string | undefined {
  const chord = chordFor(command, platform);
  return chord && formatChord(chord, platform);
}
