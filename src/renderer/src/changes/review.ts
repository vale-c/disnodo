import { useState } from 'react';
import type { PullRequestFailures, PullRequestReview, WorkspaceId } from '@shared/workspace';

/** Which side of a diff a line is on: the base's text, or the workspace's. */
export type Side = 'deletions' | 'additions';

/** A note on a range of lines in one file, for the workspace's agent. */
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
  /** Files marked reviewed, by path, with the signature of the diff that was reviewed. */
  readonly reviewed: Readonly<Record<string, string>>;
}

const empty: StoredReview = { comments: [], reviewed: {} };
const keyFor = (id: WorkspaceId) => `disnodo.review.${id}`;

function read(id: WorkspaceId): StoredReview {
  try {
    const raw = localStorage.getItem(keyFor(id));
    return raw ? { ...empty, ...(JSON.parse(raw) as Partial<StoredReview>) } : empty;
  } catch {
    return empty;
  }
}

export interface Review {
  readonly comments: readonly ReviewComment[];
  add: (comment: Omit<ReviewComment, 'id'>) => void;
  remove: (id: string) => void;
  clear: () => void;
  /** Whether the file was marked reviewed as its diff now is. */
  isReviewed: (path: string, signature: string) => boolean;
  setReviewed: (path: string, signature: string, reviewed: boolean) => void;
}

/**
 * The comments and reviewed marks on a workspace's changes, kept across relaunches. The
 * pane that holds it is keyed by workspace, so `id` is fixed for the hook's life.
 */
export function useReview(id: WorkspaceId | undefined): Review {
  const [review, setReview] = useState<StoredReview>(() => (id ? read(id) : empty));

  const update = (change: (before: StoredReview) => StoredReview) => {
    if (!id) return;
    setReview((before) => {
      const next = change(before);
      localStorage.setItem(keyFor(id), JSON.stringify(next));
      return next;
    });
  };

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

/** One item of a message to the agent: where, then the text indented under it. */
const item = (where: string, text: string) =>
  text.trim() === '' ? `- ${where}` : `- ${where}\n  ${text.trim().replace(/\n/g, '\n  ')}`;

/** The comments as one message an agent can act on, each with its file and lines. */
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

/** Characters of a pull request's review sent to the agent. */
export const reviewBudget = 30_000;

/**
 * A pull request's unresolved review, in the shape of `formatReview`: each thread under its
 * file and line, each comment under its author, then the reviews that request changes.
 */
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
  // A long review, often a bot's, stays well under what a paste may carry.
  return message.length > reviewBudget
    ? `${message.slice(0, reviewBudget)}\n\n(The review is longer; read the rest on the pull request.)`
    : message;
}

/** A pull request's failed checks as one message: each check, its link and its log's end. */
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

/** A short fingerprint of a diff, so a reviewed mark lapses when the file changes again. */
export function signature(text: string): string {
  let hash = 5381;
  for (let index = 0; index < text.length; index++) {
    hash = ((hash << 5) + hash + text.charCodeAt(index)) | 0;
  }
  return (hash >>> 0).toString(36);
}
