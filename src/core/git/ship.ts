import { execFile } from 'node:child_process';
import type { PullRequestInfo, ShipState } from '@shared/workspace';
import { childEnvironment } from '../process/environment';
import { git } from './git';

interface ShipOptions {
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  /** The branch a pull request targets, such as main. */
  readonly base: string;
}

/** Runs GitHub's CLI without prompts; rejects with its own message when it fails. */
export function gh(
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

/** One word for a pull request's checks, from `statusCheckRollup`. */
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

/**
 * The review in one word. A repository that requires no review has no decision, so the
 * latest review of each reviewer says it instead.
 */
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

/**
 * The newest pull request of each branch in a repository, open or not, in one call.
 * Rejects when `gh` cannot reach GitHub.
 */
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

/** Where the workspace's branch stands on its way to a merged pull request. */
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

/**
 * Commits everything the workspace changed (when `message` is given and anything is
 * uncommitted), pushes the branch, and, where `gh` reaches GitHub, opens a pull request
 * against the base when there is none. Each step runs only if the one before it succeeded.
 */
export async function ship(options: ShipOptions, message: string | null): Promise<ShipState> {
  const { cwd, env, base } = options;
  const before = await shipState(options);
  if (!before.branch) throw new Error('The workspace is not on a branch, so it cannot be pushed.');
  if (before.uncommitted > 0) {
    if (!message?.trim()) throw new Error('Write a commit message first.');
    await git(['add', '-A'], { cwd, env });
    await git(['commit', '-q', '-m', message.trim()], { cwd, env, timeoutMs: 120_000 });
  }
  await git(['push', '-u', 'origin', 'HEAD'], { cwd, env, timeoutMs: 120_000 });
  if (before.github.kind === 'ready' && before.pr?.state !== 'open') {
    await gh(['pr', 'create', '--fill', '--base', base, '--head', before.branch], options, 60_000);
  }
  return shipState(options);
}
