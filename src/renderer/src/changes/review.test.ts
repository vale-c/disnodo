import { describe, expect, it } from 'vitest';
import { formatFailures, formatPullRequestReview, formatReview, reviewBudget } from './review';

describe('messages to the agent', () => {
  it('gives a pull request’s review the shape of a line-comment review', () => {
    const local = formatReview([
      { id: '1', path: 'src/a.ts', side: 'additions', start: 3, end: 3, text: 'Rename this.' },
    ]);
    const remote = formatPullRequestReview({
      number: 7,
      threads: [
        { path: 'src/b.ts', line: null, comments: [{ author: 'bo', body: 'Split the file.' }] },
        {
          path: 'src/a.ts',
          line: 3,
          comments: [
            { author: 'ana', body: 'Rename this.\nIt reads as a verb.' },
            { author: 'me', body: 'Which name?' },
          ],
        },
      ],
      requests: [{ author: 'ana', body: 'Needs tests.' }],
    });
    expect(local.split('\n').slice(2, 3)).toEqual(['- src/a.ts:3']);
    expect(remote).toBe(
      [
        'Please address these review comments on pull request #7:',
        '',
        '- src/a.ts:3',
        '  ana: Rename this.',
        '  It reads as a verb.',
        '  me: Which name?',
        '- src/b.ts',
        '  bo: Split the file.',
        '- Changes requested by ana',
        '  Needs tests.',
      ].join('\n'),
    );
  });

  it('lists each failed check with its link and, for a job, its log’s end', () => {
    expect(
      formatFailures({
        number: 7,
        checks: [
          { name: 'test', conclusion: 'failure', url: 'https://x/1', log: 'FAIL a\nexit 1' },
          { name: 'ci/external', conclusion: 'error', url: null, log: null },
        ],
      }),
    ).toBe(
      [
        'These checks fail on pull request #7. Please find the cause and fix it:',
        '',
        '- test (failure)',
        '  https://x/1',
        '  Log of the failed steps, last lines:',
        '  FAIL a',
        '  exit 1',
        '- ci/external (error)',
      ].join('\n'),
    );
  });
});

describe('formatPullRequestReview budget', () => {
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
