import type {
  FailedCheck,
  PullRequestFailures,
  PullRequestReview,
  ReviewThread,
  ReviewThreadComment,
} from '@shared/workspace';
import { gh } from './ship';

interface Options {
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
}

/** Lines kept from the end of each failed job's log. */
export const logLines = 150;
/** Characters of log kept across every failed check, so the agent gets a message, not a dump. */
export const logBudget = 8_000;
/** Characters kept of one review comment. */
const bodyLimit = 4_000;
const checksLimit = 20;
const threadsLimit = 50;

/**
 * Text from GitHub, made safe to show and to type into an agent: no escape sequences or
 * control characters other than newline and tab, and at most `limit` characters.
 */
export function plainText(text: string, limit = bodyLimit): string {
  const plain = text
    // CSI and OSC sequences first, so their parameters go with them.
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?/g, '')
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '')
    .trim();
  return plain.length > limit ? `${plain.slice(0, limit)}…` : plain;
}

/**
 * The end of a failed job's log as `gh run view --log-failed` prints it: each line loses its
 * job, step and timestamp columns, blank lines and Actions' grouping markers go, and what is
 * left is cut to the last `lines` lines and `chars` characters.
 */
export function trimLog(raw: string, lines = logLines, chars = logBudget): string {
  const kept = plainText(raw, Number.POSITIVE_INFINITY)
    .split('\n')
    .map((line) =>
      line
        .replace(/^[^\t]*\t[^\t]*\t/, '')
        .replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z ?/, '')
        .trimEnd(),
    )
    .filter((line) => line.trim() !== '' && !/^##\[(?:end)?group\]/.test(line))
    .slice(-lines);
  let text = kept.join('\n');
  if (text.length > chars) {
    text = text.slice(text.length - chars);
    // Start at a whole line.
    const newline = text.indexOf('\n');
    text = `…\n${newline === -1 ? text : text.slice(newline + 1)}`;
  }
  return text;
}

interface RawCheck {
  readonly __typename?: string;
  readonly name?: string;
  readonly context?: string;
  readonly conclusion?: string;
  readonly state?: string;
  readonly detailsUrl?: string;
  readonly targetUrl?: string;
}

const failed = new Set([
  'FAILURE',
  'CANCELLED',
  'TIMED_OUT',
  'ACTION_REQUIRED',
  'ERROR',
  'STARTUP_FAILURE',
]);

/** The repository and Actions job a check's link names, so `gh` can read the job's log. */
export function actionsJob(
  url: string | null,
): { readonly repo: string; readonly job: string } | null {
  if (!url) return null;
  try {
    const { protocol, host, pathname } = new URL(url);
    const match = /^\/([\w.-]+)\/([\w.-]+)\/actions\/runs\/\d+\/jobs?\/(\d+)\/?$/.exec(pathname);
    if (protocol !== 'https:' || !match) return null;
    const [, owner = '', name = '', job = ''] = match;
    return { repo: `${host}/${owner}/${name}`, job };
  } catch {
    return null;
  }
}

/** `host/owner/name` of a pull request's address. */
export function pullRequestRepo(url: string): string | null {
  const match = /^https:\/\/([^/]+)\/([^/]+)\/([^/]+)\/pull\/\d+/.exec(url);
  return match ? `${match[1] ?? ''}/${match[2] ?? ''}/${match[3] ?? ''}` : null;
}

/**
 * The workspace branch's pull request's failed checks. A GitHub Actions job brings the end of
 * the log of its failed steps; any other check brings only its name, conclusion and link.
 */
export async function pullRequestFailures(options: Options): Promise<PullRequestFailures> {
  const pr = JSON.parse(
    await gh(['pr', 'view', '--json', 'number,url,statusCheckRollup'], options),
  ) as { number: number; url: string; statusCheckRollup: RawCheck[] | null };
  const own = pullRequestRepo(pr.url);
  const checks = (pr.statusCheckRollup ?? [])
    .filter((check) => failed.has(check.conclusion ?? check.state ?? ''))
    .slice(0, checksLimit);
  const share = Math.max(1_000, Math.floor(logBudget / Math.max(1, checks.length)));
  const results = await Promise.all(
    checks.map(async (check): Promise<FailedCheck> => {
      const url = check.detailsUrl ?? check.targetUrl ?? null;
      // Any app can post a check, and its link can name another repository the user can read;
      // only the pull request's own repository's logs are read.
      const job = actionsJob(url);
      const actions =
        job && own !== null && job.repo.toLowerCase() === own.toLowerCase() ? job : null;
      let log: string | null = null;
      if (actions) {
        const args = ['run', 'view', '--repo', actions.repo, '--job', actions.job, '--log-failed'];
        log = await gh(args, options, 30_000).then(
          (raw) => trimLog(raw, logLines, share) || '(The failed steps printed nothing.)',
          (error: unknown) =>
            `(The log could not be read: ${plainText(error instanceof Error ? error.message : String(error), 300)})`,
        );
      }
      return {
        name: plainText(check.name ?? check.context ?? 'Unnamed check', 200),
        conclusion: plainText((check.conclusion ?? check.state ?? '').toLowerCase(), 40),
        url: url?.startsWith('https://') ? plainText(url, 500) : null,
        log,
      };
    }),
  );
  return { number: pr.number, checks: results };
}

const threadsQuery = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      reviewThreads(first: 100) {
        nodes {
          isResolved
          path
          line
          originalLine
          comments(first: 20) { nodes { body author { login } } }
        }
      }
    }
  }
}`;

interface RawThread {
  readonly isResolved: boolean;
  readonly path: string;
  readonly line: number | null;
  readonly originalLine: number | null;
  readonly comments: {
    readonly nodes: readonly { body: string; author: { login: string } | null }[];
  };
}

const comment = (body: string, author: { login: string } | null): ReviewThreadComment => ({
  author: plainText(author?.login ?? 'ghost', 100),
  body: plainText(body),
});

/**
 * What reviewers left on the workspace branch's pull request that is still to do: review
 * threads nobody resolved, and the bodies of reviews that request changes.
 */
export async function pullRequestReview(options: Options): Promise<PullRequestReview> {
  const pr = JSON.parse(
    await gh(['pr', 'view', '--json', 'number,url,latestReviews'], options),
  ) as {
    number: number;
    url: string;
    latestReviews:
      readonly { state: string; body: string; author: { login: string } | null }[] | null;
  };
  const where = /^https:\/\/([^/]+)\/([^/]+)\/([^/]+)\/pull\/\d+/.exec(pr.url);
  if (!where) throw new Error(`The pull request’s address is not GitHub’s: ${pr.url}`);
  const [, host = '', owner = '', name = ''] = where;
  const raw = JSON.parse(
    await gh(
      [
        'api',
        'graphql',
        '--hostname',
        host,
        '--raw-field',
        `query=${threadsQuery}`,
        '--raw-field',
        `owner=${owner}`,
        '--raw-field',
        `name=${name}`,
        '--field',
        `number=${String(pr.number)}`,
      ],
      options,
    ),
  ) as {
    data?: {
      repository?: {
        pullRequest?: { reviewThreads?: { nodes?: readonly RawThread[] } } | null;
      } | null;
    };
  };
  const threads = (raw.data?.repository?.pullRequest?.reviewThreads?.nodes ?? [])
    .filter((thread) => !thread.isResolved)
    .slice(0, threadsLimit)
    .map((thread): ReviewThread => ({
      path: plainText(thread.path, 1_000),
      line: thread.line ?? thread.originalLine,
      comments: thread.comments.nodes
        .map((each) => comment(each.body, each.author))
        .filter((each) => each.body !== ''),
    }))
    .filter((thread) => thread.comments.length > 0);
  const requests = (pr.latestReviews ?? [])
    .filter((review) => review.state === 'CHANGES_REQUESTED')
    .map((review) => comment(review.body, review.author))
    .filter((each) => each.body !== '');
  return { number: pr.number, threads, requests };
}
