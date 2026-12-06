import { describe, expect, it } from 'vitest';
import { filterByQuery, matchScore } from './palette-filter';

const titles = [
  'Toggle Sidebar',
  'New Terminal',
  'Reload Preview',
  'Terminal: zsh',
  'Next Terminal',
];

describe('palette filter', () => {
  it('keeps every item, in order, for an empty query', () => {
    expect(filterByQuery(titles, '  ', (title) => title)).toEqual(titles);
  });

  it('matches in-order subsequences case-insensitively', () => {
    expect(matchScore('New Terminal', 'ntrm')).toBeDefined();
    expect(matchScore('New Terminal', 'mrt')).toBeUndefined();
  });

  it('ranks word-start and contiguous matches first', () => {
    expect(filterByQuery(titles, 'new t', (title) => title)[0]).toBe('New Terminal');
    expect(filterByQuery(titles, 'rp', (title) => title)[0]).toBe('Reload Preview');
    expect(filterByQuery(titles, 'term', (title) => title)).toEqual([
      'New Terminal',
      'Terminal: zsh',
      'Next Terminal',
    ]);
  });
});
