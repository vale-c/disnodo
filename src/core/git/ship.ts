import { execFile } from 'node:child_process';
import type { PullRequestInfo, ShipState } from '@shared/workspace';
import { childEnvironment } from '../process/environment';
import { git } from './git';

interface ShipOptions {
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly base: string;
}

function gh(
  args: readonly string[],
  { cwd, env }: Pick<ShipOptions, 'cwd' | 'env'>,
  timeoutMs = 30_000,
) {
  return new Promise<string>((resolve, reject) => {
    execFile(
      'gh',
      [...args],
      {
        cwd,
        env: { ...childEnvironment(env), GH_PROMPT_DISABLED: '1', NO_COLOR: '1' },
        timeout: timeoutMs,
        maxBuffer: 4 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        if (error) {
          const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
          reject(new Error(missing ? 'gh is not installed.' : stderr.trim() || error.message));
        } else resolve(stdout);
      },
    );
  });
}

interface RawCheck {
  readonly status?: string;
  readonly conclusion?: string;
  readonly state?: string;
}

function checksOf(rollup: readonly RawCheck[]): PullRequestInfo['checks'] {
  if (rollup.length === 0) return 'none';
  const failed = [
    'FAILURE',
    'CANCELLED',
    'TIMED_OUT',
    'ACTION_REQUIRED',
    'ERROR',
    'STARTUP_FAILURE',
  ];
  if (rollup.some((check) => failed.includes(check.conclusion ?? check.state ?? ''))) {
    return 'failing';
  }
  const pending = rollup.some(
    (check) =>
      (check.status !== undefined && check.status !== 'COMPLETED') ||
      check.state === 'PENDING' ||
      check.state === 'EXPECTED',
  );
  return pending ? 'pending' : 'passing';
}

const reviews: Record<string, PullRequestInfo['review']> = {
  APPROVED: 'approved',
  CHANGES_REQUESTED: 'changes requested',
  REVIEW_REQUIRED: 'review required',
};

const prFields = 'number,url,state,isDraft,statusCheckRollup,reviewDecision,latestReviews';

interface RawPullRequest {
  readonly number: number;
  readonly url: string;
  readonly state: string;
  readonly isDraft: boolean;
  readonly statusCheckRollup: RawCheck[] | null;
  readonly reviewDecision: string | null;
  readonly latestReviews?: readonly { readonly state: string }[] | null;
  readonly headRefName?: string;
}

/** Without a required review there is no decision, so reviewers' latest reviews say it. */
function reviewOf(pr: RawPullRequest): PullRequestInfo['review'] {
  const decided = reviews[pr.reviewDecision ?? ''];
  if (decided) return decided;
  const states = (pr.latestReviews ?? []).map((review) => review.state);
  if (states.includes('CHANGES_REQUESTED')) return 'changes requested';
  if (states.includes('APPROVED')) return 'approved';
  if (states.includes('COMMENTED')) return 'commented';
  return null;
}

function pullRequestInfo(pr: RawPullRequest): PullRequestInfo {
  return {
    number: pr.number,
    url: pr.url,
    state: pr.state === 'MERGED' ? 'merged' : pr.state === 'CLOSED' ? 'closed' : 'open',
    draft: pr.isDraft,
    checks: checksOf(pr.statusCheckRollup ?? []),
    review: reviewOf(pr),
  };
}

async function pullRequest(options: ShipOptions): Promise<PullRequestInfo | null> {
  let raw: string;
  try {
    raw = await gh(['pr', 'view', '--json', prFields], options);
  } catch (error) {
    if (error instanceof Error && /no (open )?pull requests? found/i.test(error.message)) {
      return null;
    }
    throw error;
  }
  return pullRequestInfo(JSON.parse(raw) as RawPullRequest);
}

export async function pullRequestsByBranch(
  options: Pick<ShipOptions, 'cwd' | 'env'>,
): Promise<Map<string, PullRequestInfo>> {
  const raw = await gh(
    ['pr', 'list', '--state', 'all', '--limit', '100', '--json', `${prFields},headRefName`],
    options,
  );
  const byBranch = new Map<string, PullRequestInfo>();
  // gh lists the newest first, so the first one seen for a branch is its latest.
  for (const pr of JSON.parse(raw) as RawPullRequest[]) {
    if (pr.headRefName && !byBranch.has(pr.headRefName)) {
      byBranch.set(pr.headRefName, pullRequestInfo(pr));
    }
  }
  return byBranch;
}

export async function shipState(options: ShipOptions): Promise<ShipState> {
  const { cwd, env } = options;
  const [branch, status] = await Promise.all([
    git(['branch', '--show-current'], { cwd, env }).then((name) => name.trim() || null),
    git(['status', '--porcelain=v1', '-z'], { cwd, env }),
  ]);
  const uncommitted = status.split('\0').filter((entry) => /^.. /.test(entry)).length;
  const ahead = await git(['rev-list', '--count', '@{upstream}..HEAD'], { cwd, env }).then(
    (count) => Number(count.trim()),
    () => null,
  );
  let pr: PullRequestInfo | null = null;
  let github: ShipState['github'] = { kind: 'ready' };
  try {
    pr = branch ? await pullRequest(options) : null;
  } catch (error) {
    github = {
      kind: 'unavailable',
      reason: error instanceof Error ? error.message : String(error),
    };
  }
  return { branch, uncommitted, ahead, pr, github };
}

async function openPullRequest(options: ShipOptions, branch: string): Promise<void> {
  const { base } = options;
  const args = ['pr', 'create', '--web', '--base', base, '--head', branch];
  const log = (ref: string) =>
    git(['log', '--reverse', '--format=%s', `${ref}..HEAD`, '--'], options);
  const subjects = (await log(`refs/remotes/origin/${base}`).catch(() => log(base)))
    .slice(0, -1)
    .split('\n');
  const title = subjects.find(Boolean);
  if (title) {
    args.push('--title', title);
    const template = await gh(
      [
        'repo',
        'view',
        '--json',
        'pullRequestTemplates',
        '--jq',
        '[.pullRequestTemplates[] | select(.filename | ascii_downcase | test("^pull_request_template[.](md|txt)$"))][0].body // ""',
      ],
      options,
    ).catch(() => null);
    if (template !== null) {
      const summary =
        subjects.length === 1
          ? (await git(['log', '-1', '--format=%b', 'HEAD', '--'], options)).trim() || title
          : subjects
              .filter(Boolean)
              .map((subject) => `- ${subject}`)
              .join('\n');
      const body = [template.trimEnd(), summary].filter(Boolean).join('\n\n');
      try {
        await gh([...args, '--body', body], options, 60_000);
        return;
      } catch (error) {
        if (!(error instanceof Error && error.message.includes('maximum URL length exceeded'))) {
          throw error;
        }
      }
    }
  }
  await gh(args, options, 60_000);
}

/** Commits (needs `message`), pushes, and opens the GitHub pull request form if none is open. */
export async function ship(options: ShipOptions, message: string | null): Promise<ShipState> {
  const { cwd, env } = options;
  const before = await shipState(options);
  if (!before.branch) throw new Error('This task is not on a branch, so it cannot be pushed.');
  if (before.uncommitted > 0) {
    if (!message?.trim()) throw new Error('Write a commit message first.');
    await git(['add', '-A'], { cwd, env });
    await git(['commit', '-q', '-m', message.trim()], { cwd, env, timeoutMs: 120_000 });
  }
  await git(['push', '-u', 'origin', 'HEAD'], { cwd, env, timeoutMs: 120_000 });
  if (before.github.kind === 'ready' && before.pr?.state !== 'open') {
    await openPullRequest(options, before.branch);
  }
  return shipState(options);
}
