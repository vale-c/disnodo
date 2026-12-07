import { screen, type BrowserWindow } from 'electron';
import type { Preferences } from '../core/storage/preferences';
import { parsePlace, placeOn, writePlace, type WindowPlace } from '../core/window/placement';

/** How long the window rests before its bounds are written, so a drag writes once. */
const settleMs = 500;

/**
 * Where the window opens: where it was, on a display that is there now. Undefined on a first
 * run, and when what was stored cannot be read, so the window opens as it always has.
 */
export function savedPlace(preferences: Preferences): WindowPlace | undefined {
  try {
    const place = parsePlace(preferences.get('window'));
    if (!place) return undefined;
    const workAreas = screen.getAllDisplays().map(({ workArea }) => workArea);
    return {
      bounds: placeOn(place.bounds, workAreas, screen.getPrimaryDisplay().workArea),
      maximized: place.maximized,
    };
  } catch (error) {
    console.error('[window] reading its saved bounds failed', error);
    return undefined;
  }
}

/** Writes the window's bounds once they rest after a change, and as it closes. */
export function rememberPlace(window: BrowserWindow, preferences: Preferences): void {
  let written: string | undefined;
  let timer: NodeJS.Timeout | undefined;
  const save = () => {
    clearTimeout(timer);
    timer = undefined;
    if (window.isDestroyed()) return;
    try {
      const place = writePlace({
        bounds: window.getNormalBounds(),
        maximized: window.isMaximized(),
      });
      if (place === written) return;
      preferences.set('window', place);
      written = place;
    } catch (error) {
      // The window works without it; the next change tries again.
      console.error('[window] saving its bounds failed', error);
    }
  };
  const changed = () => {
    clearTimeout(timer);
    timer = setTimeout(save, settleMs);
  };
  window.on('resize', changed);
  window.on('move', changed);
  window.on('maximize', changed);
  window.on('unmaximize', changed);
  // A quit within the wait would lose the last change.
  window.on('close', save);
  window.on('closed', () => {
    clearTimeout(timer);
  });
}
