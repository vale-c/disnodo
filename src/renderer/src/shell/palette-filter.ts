function normalize(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').trim();
}

function fuzzyScore(text: string, needle: string): number | undefined {
  let score = 0;
  let from = 0;
  let previous = -2;
  for (const char of needle) {
    if (char === ' ') continue;
    const index = text.indexOf(char, from);
    if (index === -1) return undefined;
    const atWordStart = index === 0 || !/[\p{L}\p{N}]/u.test(text[index - 1] ?? '');
    if (index !== previous + 1) score += atWordStart ? 1 : 3 + (index - from);
    previous = index;
    from = index + 1;
  }
  return score;
}

export function matchScore(text: string, query: string): number | undefined {
  const needle = normalize(query);
  const haystack = normalize(text);
  if (!needle || needle === haystack) return 0;
  const terms = needle.split(/\s+/);
  const words = haystack.split(/[^\p{L}\p{N}]+/u);
  if (terms.every((term) => words.some((word) => word.startsWith(term)))) {
    return haystack.includes(needle) ? 1 : 2;
  }
  if (haystack.includes(needle)) return 3;
  const fuzzy = fuzzyScore(haystack, needle);
  return fuzzy === undefined ? undefined : 5 + fuzzy / (1 + fuzzy);
}

export function filterByQuery<T>(
  items: readonly T[],
  query: string,
  text: (item: T) => string,
  extra?: (item: T) => string,
): T[] {
  return items
    .map((item, order) => {
      const title = text(item);
      const primary = matchScore(title, query);
      const secondary = extra ? matchScore(`${title} ${extra(item)}`, query) : undefined;
      const score = Math.min(
        primary ?? Infinity,
        secondary === undefined ? Infinity : 3 + secondary,
      );
      return { item, order, score };
    })
    .filter(({ score }) => Number.isFinite(score))
    .sort((a, b) => a.score - b.score || a.order - b.order)
    .map(({ item }) => item);
}
