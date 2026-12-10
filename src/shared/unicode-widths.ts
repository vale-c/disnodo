import { Unicode11Addon } from '@xterm/addon-unicode11';
import type { Terminal } from '@xterm/xterm';

/**
 * xterm.js defaults to Unicode 6 (emoji take one cell). The renderer and the main-process mirror
 * must both call this.
 */
export function enableUnicode11(terminal: Pick<Terminal, 'loadAddon' | 'unicode'>): void {
  terminal.loadAddon(new Unicode11Addon());
  terminal.unicode.activeVersion = '11';
}
