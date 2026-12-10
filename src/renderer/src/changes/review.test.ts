import { describe, expect, it } from 'vitest';
import { formatPullRequestReview, reviewBudget } from './review';

describe('formatPullRequestReview', () => {
  it('keeps a long review under what a paste may carry', () => {
    const body = 'x'.repeat(4_000);
    const message = formatPullRequestReview({
      number: 1,
      threads: Array.from({ length: 50 }, (_, index) => ({
        path: `f${String(index)}.ts`,
        line: 1,
        comments: [{ author: 'bot', body }],
      })),
      requests: [],
    });
    expect(message.length).toBeLessThan(reviewBudget + 200);
    expect(message).toContain('read the rest on the pull request');
  });
});
