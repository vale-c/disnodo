/** Room for a sign-in link with its tokens. */
export const maxAddressLength = 8_192;
/** DNS's limit. */
const maxHostLength = 253;

/** Terminal text is untrusted: other schemes can start programs, and credentials pass for the host. */
export function webAddress(raw: string): string | undefined {
  if (raw.length > maxAddressLength) return undefined;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
  // One this long could push its own end out of sight.
  if (url.hostname.length > maxHostLength) return undefined;
  url.username = '';
  url.password = '';
  // Escaping can make the parsed address several times longer than the input.
  return url.href.length > maxAddressLength ? undefined : url.href;
}
