import { basename } from 'node:path';

/** Codex cycles braille spinner frames before its title, Claude Code marks it with a star; each frame would be a new title. */
const leadingMarks = /^[⠀-⣿✳✢✶✻✽✺✱*·●○◐◑◒◓◴◵◶◷|/\\-]+\s+/u;

/** Codex ends its title with " | " and the working folder's name, cut to fit with "...". */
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

const characters = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export function clipped(text: string, limit: number): string {
  let kept = '';
  let count = 0;
  for (const { segment } of characters.segment(text)) {
    if (count++ === limit) break;
    kept += segment;
  }
  return kept;
}
