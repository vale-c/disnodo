/** Gives the keyboard back to what held it; when that is gone or hidden, `otherwise` decides. */
export function returnKeyboard(held: Element | null, otherwise: () => void): void {
  if (held instanceof HTMLElement && held !== document.body && held.checkVisibility()) {
    held.focus();
  } else {
    otherwise();
  }
}
