import { basename } from 'node:path';

/**
 * Glyphs agents put before their title to animate it: Codex cycles braille spinner frames while
 * it works, Claude Code marks its title with a star. Each frame would otherwise be a new title.
 */
const leadingMarks = /^[⠀-⣿✳✢✶✻✽✺✱*·●○◐◑◒◓◴◵◶◷|/\\-]+\s+/u;

/**
 * The title a program set, without the spinner frame before it and the folder after it. Codex
 * ends its title with " | " and the working folder's name, cut to fit with "...", which the
 * workspace already says.
 */
export function programTitle(title: string, cwd: string): string {
  let text = title.trim().replace(leadingMarks, '');
  const bar = text.lastIndexOf(' | ');
  if (bar > 0) {
    const tail = text.slice(bar + 3).trim();
    const folder = basename(cwd);
    const cut = tail.replace(/(\.\.\.|…)$/u, '');
    const namesFolder = cut === tail ? tail === folder : cut !== '' && folder.startsWith(cut);
    if (namesFolder) text = text.slice(0, bar).trimEnd();
  }
  return text;
}
