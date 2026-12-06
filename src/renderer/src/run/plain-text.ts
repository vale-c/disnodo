const escape = String.fromCharCode(27);
const bell = String.fromCharCode(7);

/** CSI sequences (colours, cursor moves), OSC sequences (titles, links) and two-byte escapes. */
const sequences = new RegExp(
  `${escape}(?:\\[[0-?]*[ -/]*[@-~]|\\][^${bell}${escape}]*(?:${bell}|${escape}\\\\)?|[@-Z\\\\-_])`,
  'g',
);

/**
 * Terminal output as plain text: escape sequences removed, and a line that
 * was redrawn with carriage returns (a progress bar) reduced to what it
 * showed last.
 */
export function plainText(raw: string): string {
  return raw
    .replace(sequences, '')
    .split('\n')
    .map((line) => {
      const content = line.replace(/\r+$/, '');
      return content.slice(content.lastIndexOf('\r') + 1);
    })
    .join('\n');
}
