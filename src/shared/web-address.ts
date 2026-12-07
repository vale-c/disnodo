/** Room for a sign-in link with its tokens, and a bound on what a program can hand over. */
export const maxAddressLength = 8_192;
/** The longest name the domain name system carries. */
const maxHostLength = 253;

/**
 * The address as a browser gets it, when it is one Disnodo opens outside itself: `http` or
 * `https` and nothing else. Text printed in a terminal is untrusted, and another scheme can
 * start a program. A name and password before the host are left out: they read as the host
 * to a hurried eye, and what is shown is what opens.
 */
export function webAddress(raw: string): string | undefined {
  if (raw.length > maxAddressLength) return undefined;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
  // No longer name resolves, and one this long could push its own end out of sight.
  if (url.hostname.length > maxHostLength) return undefined;
  url.username = '';
  url.password = '';
  // Escaping can make the parsed address several times longer than the text it came from.
  return url.href.length > maxAddressLength ? undefined : url.href;
}
