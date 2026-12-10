import { screen, type BrowserWindow } from 'electron';
import type { Preferences } from '../core/storage/preferences';
import { parsePlace, placeOn, writePlace, type WindowPlace } from '../core/window/placement';

/** A drag writes once. */
const settleMs = 500;

/** Where the window was, on a display that is there now. */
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
  window.on('close', save);
  window.on('closed', () => {
    clearTimeout(timer);
  });
}
