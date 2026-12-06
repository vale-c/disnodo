/**
 * Scores `text` against a typed query as an in-order subsequence, the way
 * command palettes match "ntt" to "New Terminal". Lower is better; undefined
 * means no match. Matches at word starts and in unbroken runs rank first.
 */
export function matchScore(text: string, query: string): number | undefined {
  const needle = query.trim().toLowerCase();
  if (needle === '') return 0;
  const haystack = text.toLowerCase();
  let score = 0;
  let from = 0;
  let previous = -2;
  for (const char of needle) {
    if (char === ' ') continue;
    const index = haystack.indexOf(char, from);
    if (index === -1) return undefined;
    const atWordStart = index === 0 || !/[a-z0-9]/.test(haystack[index - 1] ?? '');
    if (index !== previous + 1) score += atWordStart ? 1 : 3 + (index - from);
    previous = index;
    from = index + 1;
  }
  return score;
}

/** The items matching `query`, best first; ties keep their original order. */
export function filterByQuery<T>(
  items: readonly T[],
  query: string,
  text: (item: T) => string,
): T[] {
  return items
    .map((item, order) => ({ item, order, score: matchScore(text(item), query) }))
    .filter(
      (entry): entry is { item: T; order: number; score: number } => entry.score !== undefined,
    )
    .sort((a, b) => a.score - b.score || a.order - b.order)
    .map((entry) => entry.item);
}
