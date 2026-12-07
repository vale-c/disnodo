/** Room for a sign-in link with its tokens, and a bound on what a program can hand over. */
const maxAddressLength = 8_192;

/**
 * The address as a browser gets it, when it is one Disnodo opens outside itself: `http` or
 * `https` and nothing else. Text printed in a terminal is untrusted, and another scheme can
 * start a program.
 */
export function webAddress(raw: string): string | undefined {
  if (raw.length > maxAddressLength) return undefined;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return undefined;
  }
  return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined;
}
