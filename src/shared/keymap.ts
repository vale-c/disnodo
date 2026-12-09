/**
 * Application commands and their keyboard chords, shared by the renderer and
 * the native preview view so a shortcut works wherever focus is. Chords match
 * physical keys (`KeyboardEvent.code`) so they survive keyboard layouts.
 * Outside macOS, application chords use Ctrl+Shift, like terminal emulators,
 * leaving plain Ctrl combinations to the shell. Slots use Alt with a digit, as
 * terminal emulators do for tabs, and the digit no slot has returns to the
 * workspace shown before.
 */

export type AppCommandId =
  | 'palette.toggle'
  | 'workspace.new'
  | 'workspace.previous'
  | 'terminal.new'
  | 'terminal.close'
  | 'terminal.next'
  | 'terminal.previous'
  | 'terminal.focus'
  | 'request.next'
  | 'sidebar.toggle'
  | 'preview.toggle'
  | 'preview.reload'
  | 'preview.devtools'
  | 'preview.inspect'
  | 'changes.toggle'
  | 'settings.open'
  | 'agent.new'
  | 'agent.followUp'
  | 'app.quitAndStop';

export const slotNumbers = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;
export type SlotNumber = (typeof slotNumbers)[number];
export type SlotCommandId = `workspace.slot.${SlotNumber}`;
export type CommandId = AppCommandId | SlotCommandId;

export type Platform = 'darwin' | 'linux' | 'win32' | 'other';

export interface Chord {
  readonly code: string;
  readonly ctrl?: boolean;
  readonly meta?: boolean;
  readonly shift?: boolean;
  readonly alt?: boolean;
}

/** The modifier state and physical key of a key press, from the DOM or Electron. */
export interface KeyPress {
  readonly code: string;
  readonly ctrl: boolean;
  readonly meta: boolean;
  readonly shift: boolean;
  readonly alt: boolean;
}

interface Binding {
  readonly mac?: Chord;
  readonly other?: Chord;
}

const appBindings: Readonly<Record<AppCommandId, Binding>> = {
  'palette.toggle': { mac: { code: 'KeyK', meta: true }, other: ctrlShift('KeyP') },
  'workspace.new': { mac: { code: 'KeyN', meta: true }, other: ctrlShift('KeyN') },
  // Beside the slot keys, with their modifier.
  'workspace.previous': {
    mac: { code: 'Digit0', meta: true },
    other: { code: 'Digit0', alt: true },
  },
  'terminal.new': { mac: { code: 'KeyT', meta: true }, other: ctrlShift('KeyT') },
  'terminal.close': { mac: { code: 'KeyW', meta: true }, other: ctrlShift('KeyW') },
  'terminal.next': both({ code: 'Tab', ctrl: true }),
  'terminal.previous': both({ code: 'Tab', ctrl: true, shift: true }),
  'terminal.focus': both({ code: 'Backquote', ctrl: true }),
  'request.next': { mac: { code: 'KeyJ', meta: true }, other: ctrlShift('KeyJ') },
  'sidebar.toggle': { mac: { code: 'KeyB', meta: true }, other: ctrlShift('KeyB') },
  'preview.toggle': { mac: { code: 'Backslash', meta: true }, other: ctrlShift('Backslash') },
  'preview.reload': { mac: { code: 'KeyR', meta: true }, other: ctrlShift('KeyR') },
  'preview.devtools': {},
  // DevTools' own chord. In a terminal with a selection, Ctrl+Shift+C still copies.
  'preview.inspect': { mac: { code: 'KeyC', meta: true, shift: true }, other: ctrlShift('KeyC') },
  'settings.open': { mac: { code: 'Comma', meta: true }, other: { code: 'Comma', ctrl: true } },
  'agent.new': { mac: { code: 'KeyA', meta: true, shift: true }, other: ctrlShift('KeyA') },
  'changes.toggle': { mac: { code: 'KeyG', meta: true, shift: true }, other: ctrlShift('KeyG') },
  // Enter with the app's modifier: the message goes in where Enter would send it.
  'agent.followUp': { mac: { code: 'Enter', meta: true }, other: ctrlShift('Enter') },
  'app.quitAndStop': {},
};

export function slotCommand(slot: SlotNumber): SlotCommandId {
  return `workspace.slot.${slot}`;
}

export function slotOfCommand(command: CommandId): SlotNumber | undefined {
  return slotNumbers.find((slot) => slotCommand(slot) === command);
}

export function isSlotCommand(command: CommandId): command is SlotCommandId {
  return slotOfCommand(command) !== undefined;
}

/** Alt+n, or ⌘n on macOS, where Alt+n types a character. */
const slotBindings: ReadonlyMap<SlotCommandId, Binding> = new Map(
  slotNumbers.map((slot): [SlotCommandId, Binding] => {
    const code = `Digit${slot}`;
    return [slotCommand(slot), { mac: { code, meta: true }, other: { code, alt: true } }];
  }),
);

function ctrlShift(code: string): Chord {
  return { code, ctrl: true, shift: true };
}

function both(chord: Chord): Binding {
  return { mac: chord, other: chord };
}

export function chordFor(command: CommandId, platform: Platform): Chord | undefined {
  const binding = isSlotCommand(command) ? slotBindings.get(command) : appBindings[command];
  if (!binding) return undefined;
  return platform === 'darwin' ? binding.mac : binding.other;
}

function matches(chord: Chord | undefined, press: KeyPress): boolean {
  return (
    chord?.code === press.code &&
    Boolean(chord.ctrl) === press.ctrl &&
    Boolean(chord.meta) === press.meta &&
    Boolean(chord.shift) === press.shift &&
    Boolean(chord.alt) === press.alt
  );
}

export function commandForKey(press: KeyPress, platform: Platform): CommandId | undefined {
  for (const command of Object.keys(appBindings) as AppCommandId[]) {
    if (matches(chordFor(command, platform), press)) return command;
  }
  return slotNumbers
    .map(slotCommand)
    .find((command) => matches(chordFor(command, platform), press));
}

const keyLabels: Readonly<Record<string, string>> = {
  Backquote: '`',
  Backslash: '\\',
  Tab: 'Tab',
  Enter: 'Enter',
};

function keyName(chord: Chord): string {
  return keyLabels[chord.code] ?? chord.code.replace(/^(Key|Digit)/, '');
}

/** A chord as `aria-keyshortcuts` writes it, e.g. "Alt+3" or "Meta+3". */
export function ariaChord(chord: Chord): string {
  const parts = [
    chord.ctrl && 'Control',
    chord.alt && 'Alt',
    chord.shift && 'Shift',
    chord.meta && 'Meta',
    keyName(chord),
  ];
  return parts.filter(Boolean).join('+');
}

/** Human-readable chord, e.g. "⌘K" or "Ctrl+Shift+P". */
export function formatChord(chord: Chord, platform: Platform): string {
  const key = keyName(chord);
  if (platform === 'darwin') {
    return `${chord.ctrl ? '⌃' : ''}${chord.alt ? '⌥' : ''}${chord.shift ? '⇧' : ''}${chord.meta ? '⌘' : ''}${key}`;
  }
  const parts = [chord.ctrl && 'Ctrl', chord.alt && 'Alt', chord.shift && 'Shift', key];
  return parts.filter(Boolean).join('+');
}
