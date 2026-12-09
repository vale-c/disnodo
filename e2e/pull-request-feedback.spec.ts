import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { createAgentShim } from './agent-shim';
import { killSessions, terminalText, waitForTerminal } from './terminal-helpers';
import { launchWorkspace, openTerminal } from './workspace';

/** The pull request as the fake `gh` reports it: a failed Actions job, and changes requested. */
const pullRequest = {
  number: 7,
  url: 'https://github.com/acme/app/pull/7',
  state: 'OPEN',
  isDraft: false,
  reviewDecision: '',
  latestReviews: [
    { state: 'CHANGES_REQUESTED', body: 'Please add a test.', author: { login: 'ana' } },
  ],
  statusCheckRollup: [
    {
      __typename: 'CheckRun',
      name: 'unit tests',
      status: 'COMPLETED',
      conclusion: 'FAILURE',
      detailsUrl: 'https://github.com/acme/app/actions/runs/11/job/22',
    },
    { __typename: 'CheckRun', name: 'lint', status: 'COMPLETED', conclusion: 'SUCCESS' },
  ],
};

const threads = {
  data: {
    repository: {
      pullRequest: {
        reviewThreads: {
          nodes: [
            {
              isResolved: false,
              path: 'src/login.ts',
              line: 12,
              originalLine: 12,
              comments: {
                nodes: [{ body: 'Handle the empty password.', author: { login: 'ana' } }],
              },
            },
            {
              isResolved: true,
              path: 'src/old.ts',
              line: 1,
              originalLine: 1,
              comments: { nodes: [{ body: 'Already fixed.', author: { login: 'bo' } }] },
            },
          ],
        },
      },
    },
  },
};

// A failed job's log as `gh run view --log-failed` prints it, with a color code and a group.
const log = [
  'unit tests\tRun tests\t2026-12-08T10:00:00.0000000Z ##[group]Run pnpm test',
  'unit tests\tRun tests\t2026-12-08T10:00:01.0000000Z \x1b[31mFAIL\x1b[0m login.test.ts expected 401',
  'unit tests\tRun tests\t2026-12-08T10:00:02.0000000Z ##[error]Process completed with exit code 1.',
].join('\n');

// `gh` answers only what the workspace's own pull request asks; anything else fails loudly.
const gh = `dir=$(dirname "$0")
case "$1 $2" in
  "pr view") cat "$dir/pr.json" ;;
  "pr list") echo '[]' ;;
  "run view") [ "$4 $6 $7" = "github.com/acme/app 22 --log-failed" ] && cat "$dir/log.txt" ;;
  "api graphql") cat "$dir/threads.json" ;;
  *) echo "unexpected gh $*" >&2; exit 1 ;;
esac`;

test('a failed check and a review comment reach the agent from the pull request’s state words', async () => {
  test.setTimeout(60_000);
  const shim = await createAgentShim(undefined, { gh });
  await writeFile(join(shim.bin, 'pr.json'), JSON.stringify(pullRequest));
  await writeFile(join(shim.bin, 'threads.json'), JSON.stringify(threads));
  await writeFile(join(shim.bin, 'log.txt'), log);
  const launched = await launchWorkspace(shim.env, { terminal: false });
  try {
    const { window: page } = launched;
    await openTerminal(page, 'Claude Code');
    await waitForTerminal(page, /status protocol supported/);

    await page.getByRole('tab', { name: /^Changes/ }).click();
    const pr = page.getByRole('group', { name: 'Pull request #7' });
    await pr.getByRole('button', { name: 'checks fail' }).click();
    const failures = page.getByRole('dialog', { name: '1 check fails' });
    // What will be sent shows first: the log's end, without its colors or columns.
    await expect(failures).toContainText('FAIL login.test.ts expected 401');
    await expect(failures).not.toContainText('lint');
    await failures.getByRole('button', { name: 'Send failures to agent' }).click();
    await expect(failures).toBeHidden();
    // The paste arrives line by line; the last one says it all came.
    await waitForTerminal(page, /ok ##\[error\]Process completed with exit code 1\./);
    const sent = await terminalText(page);
    expect(sent).toContain('ok These checks fail on pull request #7');
    expect(sent).toContain('ok - unit tests (failure)');
    expect(sent).toContain('https://github.com/acme/app/actions/runs/11/job/22');
    expect(sent).toContain('FAIL login.test.ts expected 401');
    expect(sent).not.toContain('2026-12-08T10');

    await pr.getByRole('button', { name: 'changes requested' }).click();
    const review = page.getByRole('dialog', { name: '2 unresolved comments' });
    await expect(review).toContainText('Handle the empty password.');
    await expect(review).not.toContainText('Already fixed.');
    await review.getByRole('button', { name: 'Send review to agent' }).click();
    await waitForTerminal(page, /ok Please add a test\./);
    const reviewed = await terminalText(page);
    expect(reviewed).toContain('ok Please address these review comments on pull request #7:');
    expect(reviewed).toContain('ok - src/login.ts:12');
    expect(reviewed).toContain('ana: Handle the empty password.');
    expect(reviewed).toContain('ok - Changes requested by ana');
  } finally {
    await killSessions(launched.window);
    await launched.close();
    await shim.remove();
  }
});
