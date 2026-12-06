/**
 * Application commands and their keyboard chords, shared by the renderer and
 * the native preview view so a shortcut works wherever focus is. Chords match
 * physical keys (`KeyboardEvent.code`) so they survive keyboard layouts.
 * Outside macOS, application chords use Ctrl+Shift, like terminal emulators,
 * leaving plain Ctrl combinations to the shell.
 */

export type CommandId =
  | 'palette.toggle'
  | 'workspace.new'
  | 'terminal.new'
  | 'terminal.close'
  | 'terminal.next'
  | 'terminal.previous'
  | 'terminal.focus'
  | 'sidebar.toggle'
  | 'preview.toggle'
  | 'preview.reload'
  | 'preview.devtools';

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

const bindings: Readonly<Record<CommandId, Binding>> = {
  'palette.toggle': { mac: { code: 'KeyK', meta: true }, other: ctrlShift('KeyP') },
  'workspace.new': { mac: { code: 'KeyN', meta: true }, other: ctrlShift('KeyN') },
  'terminal.new': { mac: { code: 'KeyT', meta: true }, other: ctrlShift('KeyT') },
  'terminal.close': { mac: { code: 'KeyW', meta: true }, other: ctrlShift('KeyW') },
  'terminal.next': both({ code: 'Tab', ctrl: true }),
  'terminal.previous': both({ code: 'Tab', ctrl: true, shift: true }),
  'terminal.focus': both({ code: 'Backquote', ctrl: true }),
  'sidebar.toggle': { mac: { code: 'KeyB', meta: true }, other: ctrlShift('KeyB') },
  'preview.toggle': { mac: { code: 'Backslash', meta: true }, other: ctrlShift('Backslash') },
  'preview.reload': { mac: { code: 'KeyR', meta: true }, other: ctrlShift('KeyR') },
  'preview.devtools': {},
};

function ctrlShift(code: string): Chord {
  return { code, ctrl: true, shift: true };
}

function both(chord: Chord): Binding {
  return { mac: chord, other: chord };
}

export function chordFor(command: CommandId, platform: Platform): Chord | undefined {
  const binding = bindings[command];
  return platform === 'darwin' ? binding.mac : binding.other;
}

export function commandForKey(press: KeyPress, platform: Platform): CommandId | undefined {
  for (const command of Object.keys(bindings) as CommandId[]) {
    const chord = chordFor(command, platform);
    if (
      chord?.code === press.code &&
      Boolean(chord.ctrl) === press.ctrl &&
      Boolean(chord.meta) === press.meta &&
      Boolean(chord.shift) === press.shift &&
      Boolean(chord.alt) === press.alt
    ) {
      return command;
    }
  }
  return undefined;
}

const keyLabels: Readonly<Record<string, string>> = {
  Backquote: '`',
  Backslash: '\\',
  Tab: 'Tab',
};

/** Human-readable chord, e.g. "⌘K" or "Ctrl+Shift+P". */
export function formatChord(chord: Chord, platform: Platform): string {
  const key = keyLabels[chord.code] ?? chord.code.replace(/^(Key|Digit)/, '');
  if (platform === 'darwin') {
    return `${chord.ctrl ? '⌃' : ''}${chord.alt ? '⌥' : ''}${chord.shift ? '⇧' : ''}${chord.meta ? '⌘' : ''}${key}`;
  }
  const parts = [chord.ctrl && 'Ctrl', chord.alt && 'Alt', chord.shift && 'Shift', key];
  return parts.filter(Boolean).join('+');
}
