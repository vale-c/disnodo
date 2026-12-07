import {
  ariaChord,
  chordFor,
  formatChord,
  slotCommand,
  type CommandId,
  type SlotNumber,
} from '@shared/keymap';

export const platform = window.disnodo.platform;

/** The shortcut for a command as this platform writes it, if it has one. */
export function shortcutLabel(command: CommandId): string | undefined {
  const chord = chordFor(command, platform);
  return chord && formatChord(chord, platform);
}

export function slotAriaShortcut(slot: SlotNumber): string | undefined {
  const chord = chordFor(slotCommand(slot), platform);
  return chord && ariaChord(chord);
}
