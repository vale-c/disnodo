/**
 * Gives the keyboard back to what held it. When that is gone or hidden, `otherwise` decides
 * where it goes, so it never rests on nothing.
 */
export function returnKeyboard(held: Element | null, otherwise: () => void): void {
  if (held instanceof HTMLElement && held !== document.body && held.checkVisibility()) {
    held.focus();
  } else {
    otherwise();
  }
}
