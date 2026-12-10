import type { MissingTool } from './missing-tool';

export type ProjectId = string & { readonly __brand: 'ProjectId' };
export type WorkspaceId = string & { readonly __brand: 'WorkspaceId' };

/** An empty string means "none". */
export interface RecipeDraft {
  readonly setup: string;
  readonly run: string;
  /** Untracked project files copied into each new workspace. */
  readonly files: readonly string[];
}

export type RecipeStatus =
  | { readonly kind: 'missing'; readonly suggestion: RecipeDraft }
  | { readonly kind: 'invalid'; readonly error: string }
  | {
      readonly kind: 'unapproved';
      readonly recipe: RecipeDraft;
      readonly fingerprint: string;
      readonly changed: boolean;
    }
  | { readonly kind: 'approved'; readonly recipe: RecipeDraft; readonly fingerprint: string };

export interface ProjectInfo {
  readonly id: ProjectId;
  readonly name: string;
  readonly gone: boolean;
  readonly displayRoot: string;
  /** Or a short commit when detached. */
  readonly base: string;
  readonly workspacesDisplayRoot: string;
  readonly recipe: RecipeStatus;
  /** Null when absent; saving refuses if it changed since. */
  readonly recipeRevision: string | null;
  readonly missingPackageManager: MissingTool | null;
}

/** `unknown`: not checked yet, or Git could not list worktrees. */
export type CheckoutState =
  | { readonly kind: 'ready'; readonly branch: string | null }
  | { readonly kind: 'missing' }
  | { readonly kind: 'incomplete' }
  | { readonly kind: 'unknown' };

/** Forgetting loses nothing once the checkout is gone or half-made. */
export function isForgettable(checkout: CheckoutState): boolean {
  return checkout.kind === 'missing' || checkout.kind === 'incomplete';
}

export interface ProcessExit {
  readonly code: number | null;
  readonly signal: string | null;
}

export interface ServicePage {
  readonly url: string;
  readonly port: number;
}

/** `since` is in epoch milliseconds. */
export type EnvironmentState =
  | { readonly phase: 'idle' }
  | { readonly phase: 'setting-up'; readonly since: number }
  /** `exit` is null when the files could not be copied. */
  | {
      readonly phase: 'setup-failed';
      readonly since: number;
      readonly exit: ProcessExit | null;
      readonly missing?: MissingTool;
    }
  /** `page` stays null until a listener the service owns answers HTTP. */
  | { readonly phase: 'running'; readonly since: number; readonly page: ServicePage | null }
  | { readonly phase: 'stopping' }
  | {
      readonly phase: 'exited';
      readonly since: number;
      readonly exit: ProcessExit;
      readonly missing?: MissingTool;
    }
  | { readonly phase: 'port-conflict'; readonly since: number; readonly ports: readonly number[] }
  | {
      readonly phase: 'ports-still-bound';
      readonly since: number;
      readonly ports: readonly number[];
    };

export interface BranchHolder {
  readonly displayPath: string;
  readonly workspace: { readonly name: string; readonly archived: boolean } | null;
  /** Prunable per Git; a locked folder on an unmounted drive still holds the branch. */
  readonly gone: boolean;
}

export interface BranchInfo {
  /** For a remote-tracking branch, with its remote: `origin/fix`. */
  readonly name: string;
  readonly commit: string;
  /** Of its last commit, in epoch milliseconds. */
  readonly date: number;
  readonly holder: BranchHolder | null;
  /** Set for a remote-tracking branch with no local branch of its name. */
  readonly remote: string | null;
}

/** `from` names a commit to branch from, the project's checkout when absent. */
export type BranchChoice =
  | { readonly kind: 'new'; readonly name?: string | undefined; readonly from?: string | undefined }
  | { readonly kind: 'existing'; readonly name: string };

export interface WorkspaceRequest {
  readonly name: string;
  /** False when Disnodo made the name up: it is numbered past taken names, and a better title may replace it. */
  readonly named?: boolean | undefined;
  /** A new branch named after the workspace when absent. */
  readonly branch?: BranchChoice | undefined;
}

export const forgetting = (workspace: { readonly name: string; readonly archived: boolean }) =>
  workspace.archived ? `Restore ${workspace.name} and forget it` : `Forget ${workspace.name}`;

export const branchRefusals = {
  checkedOut: (branch: string, { displayPath, workspace, gone }: BranchHolder) => {
    if (!gone) {
      const whose = workspace === null ? '' : `, the folder of ${workspace.name}`;
      return `${branch} is checked out in ${displayPath}${whose}. A branch can be checked out in one folder at a time.`;
    }
    return workspace === null
      ? `Git still has ${branch} checked out in ${displayPath}, a folder that is gone. Run git worktree prune in the project to free the branch.`
      : `Git still has ${branch} checked out in ${displayPath}, the folder of ${workspace.name}, which is gone. ${forgetting(workspace)}, then run git worktree prune in the project to free the branch.`;
  },
} as const;

export interface WorkspaceInfo {
  readonly id: WorkspaceId;
  readonly projectId: ProjectId;
  readonly name: string;
  /** Not necessarily checked out; see `currentBranch`. */
  readonly branch: string;
  readonly path: string;
  readonly displayPath: string;
  readonly archived: boolean;
  readonly checkout: CheckoutState;
  /** The first is its PORT. */
  readonly ports: readonly number[];
  readonly prepared: boolean;
  readonly environment: EnvironmentState;
}

export const workspaceNameLimit = 200;

export const nameRefusals = {
  empty: 'A workspace needs a name.',
  taken: (project: string, name: string) => `${project} already has a workspace named ${name}.`,
} as const;

export function currentBranch(workspace: WorkspaceInfo): string {
  const { checkout } = workspace;
  return checkout.kind === 'ready' && checkout.branch !== null ? checkout.branch : workspace.branch;
}

/** In characters. */
export const outputLimit = 256 * 1024;

export interface OutputSlice {
  /** Offset in everything ever written; older text was dropped. */
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

const slugLimit = 60;

/** Empty when `name` has no usable characters. */
export function workspaceSlug(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9._]+/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/^[-.]+/, '')
    .slice(0, slugLimit)
    .replace(/[-.]+$/, '')
    .replace(/\.lock$/, '-lock');
}

/**
 * A name Git accepts as a branch: a valid one unchanged, otherwise the fewest changes that make it
 * valid. Empty when nothing usable is left.
 */
export function branchNameFor(input: string): string {
  const name = input
    .trim()
    .replace(/\s*\/\s*/g, '/')
    .replace(/\s+/g, '-')
    // eslint-disable-next-line no-control-regex
    .replace(/[~^:?*[\\\x00-\x1f\x7f]/g, '')
    .replaceAll('@{', '@')
    .replace(/\.{2,}/g, '.')
    .split('/')
    .map((part) =>
      part
        .replace(/^\.+/, '')
        .replace(/(\.lock)+$/, '')
        .replace(/\.+$/, ''),
    )
    .filter((part) => part !== '')
    .join('/')
    .replace(/^-+/, '');
  return name === '@' || name === 'HEAD' ? '' : name;
}

export interface Removal {
  /** `XY path` lines from `git status --porcelain`. */
  readonly changes: readonly string[];
  /** Deleting with it discards exactly these changes. */
  readonly fingerprint: string;
  /** The lock reason, '' for none given; null when unlocked. */
  readonly locked: string | null;
  readonly jobs: readonly string[];
}

export interface ChangedFile {
  readonly path: string;
  readonly oldPath: string | null;
  readonly status: 'added' | 'modified' | 'deleted' | 'renamed';
  /** Null for a binary file or one too large to count. */
  readonly additions: number | null;
  readonly deletions: number | null;
}

export interface ChangeSummary {
  readonly fileCount: number;
  readonly additions: number;
  readonly deletions: number;
}

export interface WorkspaceChanges extends ChangeSummary {
  readonly base: string;
  readonly files: readonly ChangedFile[];
  /** Includes untracked files. */
  readonly patch: string;
  readonly truncated: boolean;
}

/** Newest first. */
export interface WorkspaceCommits {
  readonly base: string;
  /** At most the newest few; `total` counts all. */
  readonly commits: readonly { readonly hash: string; readonly subject: string }[];
  readonly total: number;
}

/** Relative to the checkout, without Git-ignored files. */
export interface WorkspaceFiles {
  readonly paths: readonly string[];
  readonly truncated: boolean;
}

export type FileContent =
  | {
      readonly kind: 'text';
      readonly text: string;
      /** A save is refused if the file changed since. */
      readonly version: string;
      readonly readOnly: string | null;
    }
  | { readonly kind: 'binary' }
  | { readonly kind: 'too-large'; readonly size: number };

export type FileSave =
  { readonly kind: 'saved'; readonly version: string } | { readonly kind: 'conflict' };

export interface PullRequestInfo {
  readonly number: number;
  readonly url: string;
  readonly state: 'open' | 'merged' | 'closed';
  readonly draft: boolean;
  readonly checks: 'passing' | 'failing' | 'pending' | 'none';
  readonly review: 'approved' | 'changes requested' | 'review required' | 'commented' | null;
}

export interface FailedCheck {
  readonly name: string;
  readonly conclusion: string;
  readonly url: string | null;
  /** Null for a check that is not a GitHub Actions job. */
  readonly log: string | null;
}

export interface ReviewThreadComment {
  readonly author: string;
  readonly body: string;
}

export interface ReviewThread {
  readonly path: string;
  /** Null for a comment on the whole file. */
  readonly line: number | null;
  readonly comments: readonly ReviewThreadComment[];
}

export interface PullRequestReview {
  readonly number: number;
  readonly threads: readonly ReviewThread[];
  readonly requests: readonly ReviewThreadComment[];
}

export interface PullRequestFailures {
  readonly number: number;
  readonly checks: readonly FailedCheck[];
}

export interface ShipState {
  readonly branch: string | null;
  readonly uncommitted: number;
  /** Null when the branch has no upstream. */
  readonly ahead: number | null;
  readonly pr: PullRequestInfo | null;
  readonly github:
    { readonly kind: 'ready' } | { readonly kind: 'unavailable'; readonly reason: string };
}
