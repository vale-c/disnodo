import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  actionsJob,
  logBudget,
  plainText,
  pullRequestFailures,
  pullRequestReview,
  trimLog,
} from './feedback';

describe('trimLog', () => {
  it('keeps the last lines without gh’s columns, colors, blanks or group markers', () => {
    const raw = [
      'build\tSet up job\t2026-12-08T10:00:00.0000000Z ##[group]Runner',
      'build\tSet up job\t2026-12-08T10:00:00.1000000Z ##[endgroup]',
      'build\tRun tests\t2026-12-08T10:00:01.0000000Z \x1b[31mFAIL\x1b[0m src/a.test.ts',
      'build\tRun tests\t2026-12-08T10:00:01.1000000Z ',
      'build\tRun tests\t2026-12-08T10:00:02.0000000Z ##[error]Process completed with exit code 1.',
    ].join('\n');
    expect(trimLog(raw)).toBe('FAIL src/a.test.ts\n##[error]Process completed with exit code 1.');
  });

  it('keeps at most the last lines and characters asked for, starting at a whole line', () => {
    const raw = Array.from({ length: 400 }, (_, index) => `line ${index}`).join('\n');
    expect(trimLog(raw).split('\n')).toHaveLength(150);
    expect(trimLog(raw).endsWith('line 399')).toBe(true);
    const short = trimLog(raw, 150, 50);
    expect(short.length).toBeLessThanOrEqual(52);
    expect(short).toMatch(/^…\nline \d+\n/);
    expect(trimLog('x'.repeat(logBudget * 3)).length).toBeLessThanOrEqual(logBudget + 2);
  });
});

describe('plainText', () => {
  it('drops escape sequences and control characters, and bounds the length', () => {
    expect(plainText('a\x1b]0;title\x07b\x1b[2Jc\x00\x7fd\r\ne\tf')).toBe('abcd\ne\tf');
    expect(plainText('abcdef', 3)).toBe('abc…');
  });
});

describe('actionsJob', () => {
  it('reads the repository and job from an Actions job link, and nothing else', () => {
    expect(actionsJob('https://github.com/o/r/actions/runs/12/job/34')).toEqual({
      repo: 'github.com/o/r',
      job: '34',
    });
    expect(actionsJob('https://ci.example.com/build/1')).toBeNull();
    expect(actionsJob('http://github.com/o/r/actions/runs/12/job/34')).toBeNull();
    expect(actionsJob('https://github.com/o/r/actions/runs/12/job/34;rm')).toBeNull();
    expect(actionsJob(null)).toBeNull();
  });
});

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

/** A `gh` on PATH that answers from a script and records each call's arguments. */
async function fakeGh(script: string) {
  const bin = await mkdtemp(join(tmpdir(), 'disnodo-gh-'));
  cleanups.push(() => rm(bin, { recursive: true, force: true }));
  const calls = join(bin, 'calls');
  await writeFile(join(bin, 'gh'), `#!/bin/sh\nprintf '%s\\n' "$*" >> '${calls}'\n${script}\n`);
  await chmod(join(bin, 'gh'), 0o755);
  return {
    options: { cwd: bin, env: { ...process.env, PATH: `${bin}:${process.env['PATH'] ?? ''}` } },
    calls: async () => (await readFile(calls, 'utf8')).trim().split('\n'),
  };
}

describe('pullRequestFailures', () => {
  it('reads the log of each failed Actions job, and only links other checks', async () => {
    const rollup = JSON.stringify({
      number: 7,
      url: 'https://github.com/O/r/pull/7',
      statusCheckRollup: [
        {
          __typename: 'CheckRun',
          name: 'elsewhere',
          conclusion: 'FAILURE',
          detailsUrl: 'https://github.com/other/secret/actions/runs/1/job/2',
        },
        {
          __typename: 'CheckRun',
          name: 'test',
          conclusion: 'FAILURE',
          detailsUrl: 'https://github.com/o/r/actions/runs/5/job/9',
        },
        { __typename: 'CheckRun', name: 'lint', conclusion: 'SUCCESS' },
        {
          __typename: 'StatusContext',
          context: 'ci/external',
          state: 'ERROR',
          targetUrl: 'https://ci.example.com/1',
        },
      ],
    });
    const gh = await fakeGh(`case "$1" in
  pr) printf '%s' '${rollup}' ;;
  run) printf 'test\\tRun\\t2026-12-08T10:00:00Z boom\\n' ;;
esac`);
    expect(await pullRequestFailures(gh.options)).toEqual({
      number: 7,
      checks: [
        {
          name: 'elsewhere',
          conclusion: 'failure',
          url: 'https://github.com/other/secret/actions/runs/1/job/2',
          log: null,
        },
        {
          name: 'test',
          conclusion: 'failure',
          url: 'https://github.com/o/r/actions/runs/5/job/9',
          log: 'boom',
        },
        { name: 'ci/external', conclusion: 'error', url: 'https://ci.example.com/1', log: null },
      ],
    });
    const calls = await gh.calls();
    expect(calls).toContain('run view --repo github.com/o/r --job 9 --log-failed');
    // A check may link to any repository; only the pull request's own logs are read.
    expect(calls.filter((call) => call.startsWith('run '))).toHaveLength(1);
  });
});

describe('pullRequestReview', () => {
  it('gathers unresolved threads and change requests of the branch’s own pull request', async () => {
    const pr = JSON.stringify({
      number: 7,
      url: 'https://github.com/o/r/pull/7',
      latestReviews: [
        { state: 'CHANGES_REQUESTED', body: 'Needs tests.', author: { login: 'ana' } },
        { state: 'COMMENTED', body: 'Nice.', author: { login: 'bo' } },
      ],
    });
    const threads = JSON.stringify({
      data: {
        repository: {
          pullRequest: {
            reviewThreads: {
              nodes: [
                {
                  isResolved: false,
                  path: 'src/a.ts',
                  line: 3,
                  originalLine: 2,
                  comments: { nodes: [{ body: 'Rename this.', author: { login: 'ana' } }] },
                },
                {
                  isResolved: true,
                  path: 'src/b.ts',
                  line: 1,
                  originalLine: 1,
                  comments: { nodes: [{ body: 'Done.', author: { login: 'bo' } }] },
                },
              ],
            },
          },
        },
      },
    });
    const gh = await fakeGh(`case "$1" in
  pr) printf '%s' '${pr}' ;;
  api) printf '%s' '${threads}' ;;
esac`);
    expect(await pullRequestReview(gh.options)).toEqual({
      number: 7,
      threads: [{ path: 'src/a.ts', line: 3, comments: [{ author: 'ana', body: 'Rename this.' }] }],
      requests: [{ author: 'ana', body: 'Needs tests.' }],
    });
    const calls = (await gh.calls()).join('\n');
    expect(calls).toContain('api graphql --hostname github.com');
    expect(calls).toContain('owner=o --raw-field name=r --field number=7');
  });
});
