const escape = String.fromCharCode(27);
const bell = String.fromCharCode(7);

const sequences = new RegExp(
  `${escape}(?:\\[[0-?]*[ -/]*[@-~]|\\][^${bell}${escape}]*(?:${bell}|${escape}\\\\)?|[@-Z\\\\-_])`,
  'g',
);

/** Strips escape sequences and reduces a line redrawn with carriage returns to its last state. */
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
