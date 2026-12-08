/** Project and workspace shapes shared by the core, the desktop layer and the renderer. */

import type { MissingTool } from './missing-tool';

export type ProjectId = string & { readonly __brand: 'ProjectId' };
export type WorkspaceId = string & { readonly __brand: 'WorkspaceId' };

/** A recipe as the user reads and edits it; an empty string means "none". */
export interface RecipeDraft {
  readonly setup: string;
  readonly run: string;
  /** Untracked files copied from the project into each new workspace. */
  readonly files: readonly string[];
}

/** What Disnodo knows about a project's `.disnodo/environment.json`. */
export type RecipeStatus =
  | { readonly kind: 'missing'; readonly suggestion: RecipeDraft }
  | { readonly kind: 'invalid'; readonly error: string }
  | {
      readonly kind: 'unapproved';
      readonly recipe: RecipeDraft;
      readonly fingerprint: string;
      /** Another version of the recipe was approved before, so this one is a change. */
      readonly changed: boolean;
    }
  | { readonly kind: 'approved'; readonly recipe: RecipeDraft; readonly fingerprint: string };

export interface ProjectInfo {
  readonly id: ProjectId;
  readonly name: string;
  /** The project's folder no longer exists, so nothing can be created or run from it. */
  readonly gone: boolean;
  /** The main checkout, with the home directory abbreviated to `~`. */
  readonly displayRoot: string;
  /** The branch new workspaces start from, or a short commit when detached. */
  readonly base: string;
  /** The folder new workspaces are created in, with the home directory abbreviated. */
  readonly workspacesDisplayRoot: string;
  readonly recipe: RecipeStatus;
  /** The recipe file's revision as read, or null when absent; saving checks it is unchanged. */
  readonly recipeRevision: string | null;
  /** The project's package manager, when the PATH setup runs with lacks it. */
  readonly missingPackageManager: MissingTool | null;
}

/**
 * The workspace's checkout as Git and the filesystem report it. `missing`:
 * Git no longer lists it, or its directory is gone. `incomplete`: a creation
 * was interrupted before Git finished it. `unknown`: not checked yet, or Git
 * could not list the project's worktrees.
 */
export type CheckoutState =
  | { readonly kind: 'ready'; readonly branch: string | null }
  | { readonly kind: 'missing' }
  | { readonly kind: 'incomplete' }
  | { readonly kind: 'unknown' };

/** Whether the checkout was seen gone or half-made, so forgetting the workspace loses nothing. */
export function isForgettable(checkout: CheckoutState): boolean {
  return checkout.kind === 'missing' || checkout.kind === 'incomplete';
}

export interface ProcessExit {
  readonly code: number | null;
  readonly signal: string | null;
}

/** The page a running service serves, found on a listener its own processes hold. */
export interface ServicePage {
  readonly url: string;
  readonly port: number;
}

/**
 * One workspace's environment. Only one of setup and the service runs at a
 * time; `since` is when the current phase began, in epoch milliseconds.
 */
export type EnvironmentState =
  | { readonly phase: 'idle' }
  | { readonly phase: 'setting-up'; readonly since: number }
  /** Setup failed: its command exited unsuccessfully, or its files could not be copied (exit null). */
  | {
      readonly phase: 'setup-failed';
      readonly since: number;
      readonly exit: ProcessExit | null;
      /** Setup exited because its shell could not find this command. */
      readonly missing?: MissingTool;
    }
  /** Alive. `page` stays null until a listener the service owns answers HTTP. */
  | { readonly phase: 'running'; readonly since: number; readonly page: ServicePage | null }
  | { readonly phase: 'stopping' }
  /** The service ended without being asked to. */
  | {
      readonly phase: 'exited';
      readonly since: number;
      readonly exit: ProcessExit;
      /** The service exited because its shell could not find this command. */
      readonly missing?: MissingTool;
    }
  /** Something outside the workspace holds its ports, so nothing was started. */
  | { readonly phase: 'port-conflict'; readonly since: number; readonly ports: readonly number[] }
  /** The service's processes are gone, but some that escaped them still hold its ports. */
  | {
      readonly phase: 'ports-still-bound';
      readonly since: number;
      readonly ports: readonly number[];
    };

/** The folder that has a branch checked out. Git allows a branch one folder at a time. */
export interface BranchHolder {
  /** The folder, with the home directory abbreviated to `~`. */
  readonly displayPath: string;
  /** The workspace whose folder it is, when it is one's. */
  readonly workspace: { readonly name: string; readonly archived: boolean } | null;
  /**
   * Git lists the folder as gone, so `git worktree prune` frees the branch. A locked folder that
   * is away, such as one on a drive that is not mounted, still has the branch and is not gone.
   */
  readonly gone: boolean;
}

/** A local branch of a project, which a workspace can start on. */
export interface BranchInfo {
  readonly name: string;
  /** Its commit, abbreviated. */
  readonly commit: string;
  readonly holder: BranchHolder | null;
}

/** How to forget a workspace whose folder is gone. Forget is offered once it is not archived. */
export const forgetting = (workspace: { readonly name: string; readonly archived: boolean }) =>
  workspace.archived ? `Restore ${workspace.name} and forget it` : `Forget ${workspace.name}`;

/** Why a branch cannot be a workspace's. The window and the runtime refuse in the same words. */
export const branchRefusals = {
  checkedOut: (branch: string, { displayPath, workspace, gone }: BranchHolder) => {
    if (!gone) {
      const whose = workspace === null ? '' : `, the folder of ${workspace.name}`;
      return `${branch} is checked out in ${displayPath}${whose}. A branch can be checked out in one folder at a time.`;
    }
    // A folder removed by hand: Git keeps its record of the checkout until it is pruned.
    return workspace === null
      ? `Git still has ${branch} checked out in ${displayPath}, a folder that is gone. Run git worktree prune in the project to free the branch.`
      : `Git still has ${branch} checked out in ${displayPath}, the folder of ${workspace.name}, which is gone. ${forgetting(workspace)}, then run git worktree prune in the project to free the branch.`;
  },
} as const;

export interface WorkspaceInfo {
  readonly id: WorkspaceId;
  readonly projectId: ProjectId;
  readonly name: string;
  /** The branch the workspace was created on: one Disnodo made for it, or one that was there. */
  readonly branch: string;
  /** The checkout's folder. */
  readonly path: string;
  /** `path` with the home directory abbreviated to `~`. */
  readonly displayPath: string;
  readonly archived: boolean;
  readonly checkout: CheckoutState;
  /** Ports leased to the workspace; the first is its PORT. */
  readonly ports: readonly number[];
  /** Setup succeeded for the current recipe's setup command and files. */
  readonly prepared: boolean;
  readonly environment: EnvironmentState;
}

/** The longest name a workspace can have, in the window's field and in what the runtime takes. */
export const workspaceNameLimit = 200;

/** Why a name cannot be a workspace's. The window and the runtime refuse in the same words. */
export const nameRefusals = {
  empty: 'A workspace needs a name.',
  taken: (project: string, name: string) => `${project} already has a workspace named ${name}.`,
} as const;

/** The branch checked out in the workspace, or the one it was created on when Git reports none. */
export function currentBranch(workspace: WorkspaceInfo): string {
  const { checkout } = workspace;
  return checkout.kind === 'ready' && checkout.branch !== null ? checkout.branch : workspace.branch;
}

/** Characters of a workspace's setup and service output kept, in the runtime and in the window. */
export const outputLimit = 256 * 1024;

/** A slice of a workspace's bounded setup and service output. */
export interface OutputSlice {
  /** Offset of `text` in everything ever written; older text was dropped. */
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/** Characters kept in a workspace's branch and folder name. */
const slugLimit = 60;

/**
 * The branch and folder name for a workspace called `name`: lowercase
 * letters, digits, dots, underscores and single dashes. Empty when `name`
 * has none of those.
 */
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

/** What deleting a workspace would remove, read just before the user is asked. */
export interface Removal {
  /** Uncommitted paths Git reports in the worktree, as `XY path` from `git status --porcelain`. */
  readonly changes: readonly string[];
  /** Identifies those changes and their contents; deleting with it discards exactly them. */
  readonly fingerprint: string;
  /** Why Git has the worktree locked, '' for a lock without a reason; null when unlocked. */
  readonly locked: string | null;
  /** Jobs running in the workspace's terminals, which deleting ends. */
  readonly jobs: readonly string[];
}

/** A file that differs between a workspace's starting point and its working tree. */
export interface ChangedFile {
  readonly path: string;
  /** The path before a rename. */
  readonly oldPath: string | null;
  readonly status: 'added' | 'modified' | 'deleted' | 'renamed';
  /** Lines added and deleted; null for a binary file or one too many to count. */
  readonly additions: number | null;
  readonly deletions: number | null;
}

export interface ChangeSummary {
  readonly fileCount: number;
  readonly additions: number;
  readonly deletions: number;
}

/** A workspace's work against its base branch: commits and uncommitted changes together. */
export interface WorkspaceChanges extends ChangeSummary {
  /** The branch compared with. */
  readonly base: string;
  readonly files: readonly ChangedFile[];
  /** A unified patch of the changes, untracked files included. */
  readonly patch: string;
  /** The patch leaves out some files because the change set is too large. */
  readonly truncated: boolean;
}

/** The commits a workspace's branch has made since it left its base branch, newest first. */
export interface WorkspaceCommits {
  /** The branch compared with. */
  readonly base: string;
  /** At most the newest few. */
  readonly commits: readonly { readonly hash: string; readonly subject: string }[];
  /** How many there are in all. */
  readonly total: number;
}

/** The workspace's files, Git's ignored ones aside, as paths relative to its checkout. */
export interface WorkspaceFiles {
  readonly paths: readonly string[];
  /** The checkout holds more files than are listed. */
  readonly truncated: boolean;
}

/** One file of a workspace, read to be looked at and, when it can be, edited. */
export type FileContent =
  | {
      readonly kind: 'text';
      readonly text: string;
      /** A digest of the file's bytes: a save names it, and is refused if the file moved on. */
      readonly version: string;
      /** Why the file cannot be edited here, or null when it can. */
      readonly readOnly: string | null;
    }
  | { readonly kind: 'binary' }
  | { readonly kind: 'too-large'; readonly size: number };

/** What saving a file did: saved it, or refused because it changed on disk since it was read. */
export type FileSave =
  { readonly kind: 'saved'; readonly version: string } | { readonly kind: 'conflict' };

/** A workspace branch's pull request on GitHub, as `gh` reports it. */
export interface PullRequestInfo {
  readonly number: number;
  readonly url: string;
  readonly state: 'open' | 'merged' | 'closed';
  readonly draft: boolean;
  readonly checks: 'passing' | 'failing' | 'pending' | 'none';
  readonly review: 'approved' | 'changes requested' | 'review required' | 'commented' | null;
}

/** A check that failed on a pull request, with the end of its job's log where `gh` can read it. */
export interface FailedCheck {
  readonly name: string;
  /** How it ended, in GitHub's words, such as failure or timed_out. */
  readonly conclusion: string;
  readonly url: string | null;
  /** The last lines of the failed steps; null for a check that is not a GitHub Actions job. */
  readonly log: string | null;
}

/** One comment of a review thread. */
export interface ReviewThreadComment {
  readonly author: string;
  readonly body: string;
}

/** A review thread on a pull request that nobody resolved. */
export interface ReviewThread {
  readonly path: string;
  /** The line it is on now, or was on when the code moved; null for a comment on the file. */
  readonly line: number | null;
  readonly comments: readonly ReviewThreadComment[];
}

/** What reviewers left on a pull request that is still to do. */
export interface PullRequestReview {
  readonly number: number;
  readonly threads: readonly ReviewThread[];
  /** The bodies of reviews that request changes, by author. */
  readonly requests: readonly ReviewThreadComment[];
}

/** The pull request's failed checks. */
export interface PullRequestFailures {
  readonly number: number;
  readonly checks: readonly FailedCheck[];
}

/** Where a workspace's branch stands on its way to a merged pull request. */
export interface ShipState {
  readonly branch: string | null;
  /** Changed paths not yet committed. */
  readonly uncommitted: number;
  /** Commits not yet pushed; null when the branch has no upstream. */
  readonly ahead: number | null;
  readonly pr: PullRequestInfo | null;
  readonly github:
    { readonly kind: 'ready' } | { readonly kind: 'unavailable'; readonly reason: string };
}
