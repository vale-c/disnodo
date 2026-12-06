import { Unicode11Addon } from '@xterm/addon-unicode11';
import type { Terminal } from '@xterm/xterm';

/**
 * Measures characters with Unicode 11 widths, as the programs inside the
 * terminal do: most emoji take two cells. xterm.js defaults to Unicode 6,
 * where they take one, so text a program places by column lands one cell off.
 * The renderer and the main process mirror must both call this, or a restored
 * screen differs from the live one.
 */
export function enableUnicode11(terminal: Pick<Terminal, 'loadAddon' | 'unicode'>): void {
  terminal.loadAddon(new Unicode11Addon());
  terminal.unicode.activeVersion = '11';
}
