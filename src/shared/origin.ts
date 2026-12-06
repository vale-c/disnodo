/**
 * Returns `scheme://host[:port]` for any absolute URL, or undefined when the
 * input is not one. WHATWG `URL.origin` is the opaque string "null" for
 * non-special schemes such as `app:`, so it cannot be used to compare them.
 */
export function originOf(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    return parsed.host ? `${parsed.protocol}//${parsed.host}` : undefined;
  } catch {
    return undefined;
  }
}
