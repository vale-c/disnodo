import { useStored } from '../useStored';
import type { PullRequestFailures, PullRequestReview, WorkspaceId } from '@shared/workspace';

export type Side = 'deletions' | 'additions';

export interface ReviewComment {
  readonly id: string;
  readonly path: string;
  readonly side: Side;
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

interface StoredReview {
  readonly comments: readonly ReviewComment[];
  /** Reviewed files by path, with the signature of the diff that was reviewed. */
  readonly reviewed: Readonly<Record<string, string>>;
}

const empty: StoredReview = { comments: [], reviewed: {} };

export interface Review {
  readonly comments: readonly ReviewComment[];
  add: (comment: Omit<ReviewComment, 'id'>) => void;
  remove: (id: string) => void;
  clear: () => void;
  isReviewed: (path: string, signature: string) => boolean;
  setReviewed: (path: string, signature: string, reviewed: boolean) => void;
}

/** The comments and reviewed marks on a workspace's changes, kept across relaunches. */
// The pane is keyed by workspace: `id` is fixed for the hook's life.
export function useReview(id: WorkspaceId): Review {
  const [review, update] = useStored<StoredReview>(localStorage, `disnodo.review.${id}`, empty);

  return {
    comments: review.comments,
    add: (comment) => {
      update((before) => ({
        ...before,
        comments: [...before.comments, { ...comment, id: crypto.randomUUID() }],
      }));
    },
    remove: (commentId) => {
      update((before) => ({
        ...before,
        comments: before.comments.filter((comment) => comment.id !== commentId),
      }));
    },
    clear: () => {
      update((before) => ({ ...before, comments: [] }));
    },
    isReviewed: (path, signature) => review.reviewed[path] === signature,
    setReviewed: (path, signature, reviewed) => {
      update((before) => {
        const next = Object.fromEntries(
          Object.entries(before.reviewed).filter(([each]) => each !== path),
        );
        if (reviewed) next[path] = signature;
        return { ...before, reviewed: next };
      });
    },
  };
}

const item = (where: string, text: string) =>
  text.trim() === '' ? `- ${where}` : `- ${where}\n  ${text.trim().replace(/\n/g, '\n  ')}`;

export function formatReview(comments: readonly ReviewComment[]): string {
  const sorted = [...comments].sort((a, b) => a.path.localeCompare(b.path) || a.start - b.start);
  const items = sorted.map((comment) => {
    const lines =
      comment.start === comment.end ? `${comment.start}` : `${comment.start}-${comment.end}`;
    const where =
      comment.side === 'additions'
        ? `${comment.path}:${lines}`
        : `${comment.path} (removed lines ${lines} of the base version)`;
    return item(where, comment.text);
  });
  return `Please address these review comments on your changes:\n\n${items.join('\n')}`;
}

export const reviewBudget = 30_000;

export function formatPullRequestReview(review: PullRequestReview): string {
  const threads = [...review.threads]
    .sort((a, b) => a.path.localeCompare(b.path) || (a.line ?? 0) - (b.line ?? 0))
    .map((thread) =>
      item(
        thread.line === null ? thread.path : `${thread.path}:${thread.line}`,
        thread.comments.map((each) => `${each.author}: ${each.body}`).join('\n'),
      ),
    );
  const requests = review.requests.map((each) =>
    item(`Changes requested by ${each.author}`, each.body),
  );
  const message = `Please address these review comments on pull request #${review.number}:\n\n${[...threads, ...requests].join('\n')}`;
  // A bot's long review must stay within what a terminal paste carries.
  return message.length > reviewBudget
    ? `${message.slice(0, reviewBudget)}\n\n(The review is longer; read the rest on the pull request.)`
    : message;
}

export function formatFailures(failures: PullRequestFailures): string {
  const items = failures.checks.map((check) => {
    const lines = [
      check.url,
      check.log === null ? null : `Log of the failed steps, last lines:\n${check.log}`,
    ];
    return item(`${check.name} (${check.conclusion})`, lines.filter(Boolean).join('\n'));
  });
  return `These checks fail on pull request #${failures.number}. Please find the cause and fix it:\n\n${items.join('\n')}`;
}

/** A reviewed mark lapses when the file's signature changes. */
export function signature(text: string): string {
  let hash = 5381;
  for (let index = 0; index < text.length; index++) {
    hash = ((hash << 5) + hash + text.charCodeAt(index)) | 0;
  }
  return (hash >>> 0).toString(36);
}
