import type { Page } from '@playwright/test';

const mac = process.platform === 'darwin';
export const slotChord = (slot: number) => `${mac ? 'Meta' : 'Alt'}+${slot}`;
const app = mac ? 'Meta' : 'Control+Shift';
export const chords = {
  newTerminal: `${app}+T`,
  newTask: `${app}+N`,
  closeTerminal: `${app}+w`,
  followUp: `${app}+Enter`,
  palette: mac ? 'Meta+k' : 'Control+Shift+p',
};

/** A chord of the application, pressed with its modifiers held. */
export interface AppChord {
  readonly code: string;
  readonly key: string;
  readonly virtualKey: number;
}

/**
 * Keys with no wait between them: a number is that slot's chord, an `AppChord`
 * is pressed with Ctrl+Shift (⇧⌘ on macOS), 'Enter' and 'Escape' are those
 * keys, and any other text is typed letter by letter. Playwright's keyboard
 * waits for each key, which gives the window a frame to move focus; a fast
 * typist, or a busy window, does not.
 */
export async function burst(
  page: Page,
  ...keys: readonly (number | string | AppChord)[]
): Promise<void> {
  const session = await page.context().newCDPSession(page);
  const held = mac
    ? { code: 'MetaLeft', key: 'Meta', virtualKey: 91, bit: 4 }
    : { code: 'AltLeft', key: 'Alt', virtualKey: 18, bit: 1 };
  const key = (
    type: 'rawKeyDown' | 'keyDown' | 'keyUp',
    code: string,
    name: string,
    virtualKey: number,
    modifiers: number,
    text?: string,
  ) =>
    session.send('Input.dispatchKeyEvent', {
      type,
      code,
      key: name,
      windowsVirtualKeyCode: virtualKey,
      modifiers,
      ...(text ? { text, unmodifiedText: text } : {}),
    });
  const chord = (slot: number) => {
    const digit = [`Digit${slot}`, String(slot), 48 + slot] as const;
    return [
      key('rawKeyDown', held.code, held.key, held.virtualKey, held.bit),
      key('rawKeyDown', ...digit, held.bit),
      key('keyUp', ...digit, held.bit),
      key('keyUp', held.code, held.key, held.virtualKey, 0),
    ];
  };
  const enter = () => [
    key('keyDown', 'Enter', 'Enter', 13, 0, '\r'),
    key('keyUp', 'Enter', 'Enter', 13, 0),
  ];
  const escape = () => [
    key('rawKeyDown', 'Escape', 'Escape', 27, 0),
    key('keyUp', 'Escape', 'Escape', 27, 0),
  ];
  // Shift is 8, with Meta (4) on macOS and Ctrl (2) elsewhere.
  const appModifiers = mac ? 12 : 10;
  const appChord = ({ code, key: name, virtualKey }: AppChord) => [
    key('rawKeyDown', code, name, virtualKey, appModifiers),
    key('keyUp', code, name, virtualKey, appModifiers),
  ];
  const letters = (text: string) =>
    Array.from(text).flatMap((letter) => {
      const upper = letter.toUpperCase();
      const press = [`Key${upper}`, letter, upper.charCodeAt(0)] as const;
      return [key('keyDown', ...press, 0, letter), key('keyUp', ...press, 0)];
    });
  try {
    await Promise.all(
      keys.flatMap((next) => {
        if (typeof next === 'number') return chord(next);
        if (typeof next !== 'string') return appChord(next);
        if (next === 'Enter') return enter();
        return next === 'Escape' ? escape() : letters(next);
      }),
    );
  } finally {
    await session.detach();
  }
}
