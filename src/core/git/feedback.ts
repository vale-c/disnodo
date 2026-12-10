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

const logLines = 150;
/** Characters of log kept across all failed checks. */
export const logBudget = 8_000;
const bodyLimit = 4_000;
const checksLimit = 20;
const threadsLimit = 50;

/** GitHub text made safe to show and type into an agent: no escapes or control characters but newline and tab. */
export function plainText(text: string, limit = bodyLimit): string {
  const plain = text
    // CSI and OSC first, so their parameters go with them.
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?/g, '')
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '')
    .trim();
  return plain.length > limit ? `${plain.slice(0, limit)}…` : plain;
}

/** The tail of `gh run view --log-failed` output without its job, step and timestamp columns, blanks and group markers. */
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

/** The repository and Actions job a check's link names. */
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

function pullRequestAddress(url: string) {
  const match = /^https:\/\/([^/]+)\/([^/]+)\/([^/]+)\/pull\/\d+/.exec(url);
  return match ? { host: match[1] ?? '', owner: match[2] ?? '', name: match[3] ?? '' } : null;
}

/** Failed checks of the branch's pull request; an Actions job brings its failed log, others only name, conclusion and link. */
export async function pullRequestFailures(options: Options): Promise<PullRequestFailures> {
  const pr = JSON.parse(
    await gh(['pr', 'view', '--json', 'number,url,statusCheckRollup'], options),
  ) as { number: number; url: string; statusCheckRollup: RawCheck[] | null };
  const address = pullRequestAddress(pr.url);
  const own = address && `${address.host}/${address.owner}/${address.name}`;
  const checks = (pr.statusCheckRollup ?? [])
    .filter((check) => failed.has(check.conclusion ?? check.state ?? ''))
    .slice(0, checksLimit);
  const share = Math.max(1_000, Math.floor(logBudget / Math.max(1, checks.length)));
  const results = await Promise.all(
    checks.map(async (check): Promise<FailedCheck> => {
      const url = check.detailsUrl ?? check.targetUrl ?? null;
      // Any app can post a check linking another repository; only this repository's logs are read.
      const job = actionsJob(url);
      const actions = job?.repo.toLowerCase() === own?.toLowerCase() ? job : null;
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

/** Unresolved review threads and the bodies of reviews requesting changes. */
export async function pullRequestReview(options: Options): Promise<PullRequestReview> {
  const pr = JSON.parse(
    await gh(['pr', 'view', '--json', 'number,url,latestReviews'], options),
  ) as {
    number: number;
    url: string;
    latestReviews:
      readonly { state: string; body: string; author: { login: string } | null }[] | null;
  };
  const address = pullRequestAddress(pr.url);
  if (!address) throw new Error(`The pull request’s address is not GitHub’s: ${pr.url}`);
  const { host, owner, name } = address;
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
