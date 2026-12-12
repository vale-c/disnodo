import type { Terminal } from '@xterm/headless';

/** UTF-8, SGR, urxvt and SGR pixels. */
const mouseEncodings = new Set([1005, 1006, 1015, 1016]);

/** What the serializer leaves out; without it, clicks in a full-screen program arrive garbled after a reload. */
export class PrivateModes {
  #mouseEncoding: number | undefined;
  #cursorHidden = false;
  #cursorStyle = 0;

  constructor(terminal: Terminal) {
    // Each handler returns false, so xterm still applies the sequence itself.
    terminal.parser.registerCsiHandler({ prefix: '?', final: 'h' }, (params) => {
      this.#setModes(params, true);
      return false;
    });
    terminal.parser.registerCsiHandler({ prefix: '?', final: 'l' }, (params) => {
      this.#setModes(params, false);
      return false;
    });
    terminal.parser.registerCsiHandler({ intermediates: ' ', final: 'q' }, (params) => {
      this.#cursorStyle = typeof params[0] === 'number' ? params[0] : 0;
      return false;
    });
    terminal.parser.registerEscHandler({ final: 'c' }, () => {
      this.#mouseEncoding = undefined;
      this.#cursorHidden = false;
      this.#cursorStyle = 0;
      return false;
    });
  }

  serialize(): string {
    let sequences = '';
    if (this.#mouseEncoding !== undefined) sequences += `\x1b[?${this.#mouseEncoding}h`;
    if (this.#cursorHidden) sequences += '\x1b[?25l';
    if (this.#cursorStyle !== 0) sequences += `\x1b[${this.#cursorStyle} q`;
    return sequences;
  }

  #setModes(params: (number | number[])[], enabled: boolean): void {
    for (const mode of params) {
      if (mode === 25) {
        this.#cursorHidden = !enabled;
      } else if (typeof mode === 'number' && mouseEncodings.has(mode)) {
        if (enabled) this.#mouseEncoding = mode;
        else if (this.#mouseEncoding === mode) this.#mouseEncoding = undefined;
      }
    }
  }
}
