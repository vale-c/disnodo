import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readlink, realpath, rmdir, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { homedir } from 'node:os';
import type { DatabaseSync } from 'node:sqlite';
import {
  branchRefusals,
  forgetting,
  isForgettable,
  nameRefusals,
  workspaceSlug,
  type BranchHolder,
  type BranchInfo,
  type ChangeSummary,
  type CheckoutState,
  type EnvironmentState,
  type OutputSlice,
  type ProjectId,
  type ProjectInfo,
  type RecipeDraft,
  type RecipeStatus,
  type Removal,
  type WorkspaceId,
  type WorkspaceChanges,
  type WorkspaceCommits,
  type WorkspaceFiles,
  type FileContent,
  type FileSave,
  type WorkspaceInfo,
  type PullRequestFailures,
  type PullRequestReview,
  type ShipState,
  type PullRequestInfo,
  workspaceNameLimit,
} from '@shared/workspace';
import {
  WorkspaceEnvironment,
  type SetupResult,
  type StartResult,
  type StopResult,
} from '../environment/environment';
import { PortLeases, type LeaseOptions } from '../environment/leases';
import {
  draftOf,
  readRecipeFile,
  RecipeApprovals,
  recipeFromDraft,
  RecipeConflictError,
  recipeRevision,
  saveRecipe,
  setupFingerprintOf,
  type ApprovedRecipe,
  type LoadedRecipe,
  type RecipeRevision,
} from '../environment/recipe';
import { missingPackageManager, suggestRecipe } from '../environment/suggest';
import { changeSummary, discardFile, workspaceChanges, workspaceCommits } from '../git/changes';
import { listFiles, readWorkspaceFile, writeWorkspaceFile } from '../git/files';
import { pullRequestFailures, pullRequestReview } from '../git/feedback';
import { pullRequestsByBranch, ship, shipState } from '../git/ship';
import { cloneTarget } from '@shared/clone';
import {
  addWorktree,
  AlreadyExists,
  branchName,
  findBranch,
  git,
  listBranches,
  listWorktrees,
  type WorktreeEntry,
} from '../git/git';
import { childEnvironment } from '../process/environment';
import {
  startLocalService,
  type ServiceProcess,
  type ServiceStarter,
} from '../process/owned-process';
import { inTransaction } from '../storage/database';
import { Catalog, type ProjectRecord, type WorkspaceRecord } from './catalog';
import { WorkspaceError } from './errors';
import { currentBase, observeCheckouts, resolveRepository } from './repository';

export interface WorkspaceManagerOptions {
  readonly db: DatabaseSync;
  /** New worktrees go to `<workspacesRoot>/<project name>/<workspace slug>`. */
  readonly workspacesRoot: string;
  /** The user's login-shell environment. */
  readonly environment: Promise<NodeJS.ProcessEnv>;
  readonly leases?: LeaseOptions;
  readonly home?: string;
  /** Where services start, asked at each start; in the app by default. */
  readonly startService?: () => ServiceStarter;
}

const rename = 'Give the workspace another name.';
const branchLimit = 500;
const numberedLimit = 20;

type Closing = 'archived' | 'forgotten' | 'deleted';

/** A service the session runtime kept, waiting for its workspace's environment. */
interface KeptService {
  readonly service: ServiceProcess;
  /** The stop under way, which every stop meanwhile shares. */
  stopping?: Promise<void> | undefined;
}

export type Refusal = { readonly kind: 'no-recipe' } | { readonly kind: 'needs-approval' };

export class WorkspaceManager {
  readonly #catalog: Catalog;
  readonly #leases: PortLeases;
  readonly #approvals: RecipeApprovals;
  readonly #options: WorkspaceManagerOptions;
  readonly #environments = new Map<WorkspaceId, WorkspaceEnvironment>();
  readonly #checkouts = new Map<WorkspaceId, CheckoutState>();
  readonly #creating = new Set<WorkspaceId>();
  readonly #closing = new Map<WorkspaceId, Closing>();
  readonly #kept = new Map<WorkspaceId, KeptService>();
  readonly #changeListeners = new Set<() => void>();
  readonly #outputListeners = new Set<(id: WorkspaceId) => void>();
  readonly #commandEnv: Promise<Record<string, string>>;
  readonly #gitEnv: Promise<NodeJS.ProcessEnv>;

  constructor(options: WorkspaceManagerOptions) {
    this.#options = options;
    this.#catalog = new Catalog(options.db);
    this.#leases = new PortLeases(options.db, options.leases);
    this.#approvals = new RecipeApprovals(options.db);
    this.#commandEnv = options.environment.then(childEnvironment);
    this.#gitEnv = options.environment;
  }

  async reconcile(): Promise<void> {
    this.#leases.reconcile(new Set(this.#catalog.workspaces().map((record) => record.id)));
    await this.refresh();
  }

  async refresh(): Promise<void> {
    const records = this.#catalog.workspaces().filter((record) => !this.#creating.has(record.id));
    for (const project of this.#catalog.projects()) {
      const own = records.filter((record) => record.projectId === project.id);
      if (own.length === 0) continue;
      let states: Map<string, CheckoutState>;
      try {
        states = await observeCheckouts(
          project.root,
          own.map((record) => record.path),
          await this.#gitEnv,
        );
      } catch {
        // Only a vanished project takes its workspaces with it; a timeout says nothing about them.
        const gone = await isGone(project.root);
        states = new Map(
          own.map((record) => [record.path, { kind: gone ? 'missing' : 'unknown' }]),
        );
      }
      for (const record of own) {
        this.#checkouts.set(record.id, states.get(record.path) ?? { kind: 'unknown' });
      }
    }
    this.#emitChange();
  }

  async projects(): Promise<ProjectInfo[]> {
    return Promise.all(this.#catalog.projects().map((project) => this.#projectInfo(project)));
  }

  async cloneProject(source: string, parent: string): Promise<ProjectInfo> {
    const target = cloneTarget(source);
    if (!target) {
      throw new WorkspaceError(
        'That is not a repository URL. Paste an https or ssh URL, or owner/repo for GitHub.',
      );
    }
    const folder = join(parent, target.name);
    if (!(await isGone(folder))) {
      throw new WorkspaceError(`${folder} already exists. Add it as a folder, or clone elsewhere.`);
    }
    await git(['clone', '--', target.url, folder], {
      cwd: parent,
      env: await this.#gitEnv,
      timeoutMs: 10 * 60_000,
    });
    return this.addProject(folder);
  }

  /** The empty commit gives workspaces something to branch from. */
  async createProject(name: string, parent: string): Promise<ProjectInfo> {
    const folderName = name.trim();
    if (!/^[\w][\w.-]*$/.test(folderName) || folderName.length > 100) {
      throw new WorkspaceError('Use letters, digits, dots, dashes and underscores for the name.');
    }
    const folder = join(parent, folderName);
    if (!(await isGone(folder))) {
      throw new WorkspaceError(`${folder} already exists. Add it as a folder instead.`);
    }
    const env = await this.#gitEnv;
    await git(['init', '-q', '-b', 'main', '--', folder], { cwd: parent, env });
    await git(['commit', '-q', '--allow-empty', '-m', 'Initial commit'], { cwd: folder, env });
    return this.addProject(folder);
  }

  async addProject(folder: string): Promise<ProjectInfo> {
    const { root, name } = await resolveRepository(folder, await this.#gitEnv);
    const project = this.#catalog.addProject({
      id: randomUUID() as ProjectId,
      root,
      name,
      createdAt: Date.now(),
    });
    this.#emitChange();
    return this.#projectInfo(project);
  }

  async saveRecipe(id: ProjectId, draft: RecipeDraft, revision: RecipeRevision): Promise<void> {
    const project = this.#project(id);
    let written: LoadedRecipe;
    try {
      written = await saveRecipe(project.root, recipeFromDraft(draft), revision);
    } catch (error) {
      if (!(error instanceof RecipeConflictError)) throw error;
      throw new WorkspaceError(`${error.message}. Review it again.`, { cause: error });
    }
    this.#approvals.approve(project.id, written);
    this.#emitChange();
  }

  async approveRecipe(id: ProjectId, fingerprint: string): Promise<void> {
    const project = this.#project(id);
    const { loaded } = await readRecipeFile(project.root);
    if (loaded?.fingerprint !== fingerprint) {
      throw new WorkspaceError(
        'The recipe changed on disk since you reviewed it. Review it again.',
      );
    }
    this.#approvals.approve(project.id, loaded);
    this.#emitChange();
  }

  /** Forgets a project's records, and its workspaces' if its folder is gone. Returns the workspace folders left on disk. */
  async forgetProject(
    id: ProjectId,
    beforeRemoval?: (workspaces: readonly WorkspaceId[]) => void,
  ): Promise<string[]> {
    const project = this.#project(id);
    const own = () => this.#catalog.workspaces().filter((record) => record.projectId === id);
    const gone = await isGone(project.root);
    const records = own();
    if (records.length > 0 && !gone) {
      throw new WorkspaceError(`${project.name} still has workspaces, so Disnodo keeps it.`);
    }
    for (const record of records) {
      if (this.#creating.has(record.id)) {
        throw new WorkspaceError(`${record.name} is still being created.`);
      }
      const closing = this.#closing.get(record.id);
      if (closing) throw new WorkspaceError(`${record.name} is being ${closing}.`);
    }
    for (const record of records) this.#closing.set(record.id, 'forgotten');
    try {
      for (const record of records) await this.#stopCompletely(record.id, 'forget the project');
      const folders = await Promise.all(
        records.map(async (record) => ((await isGone(record.path)) ? [] : [record.path])),
      );
      // Read again with nothing awaited after it, so what is deleted is what was stopped.
      const now = own();
      if (now.length !== records.length || now.some((record) => this.#creating.has(record.id))) {
        throw new WorkspaceError(`${project.name} gained a workspace meanwhile. Try again.`);
      }
      beforeRemoval?.(records.map((record) => record.id));
      inTransaction(this.#options.db, () => {
        for (const record of records) {
          this.#leases.release(record.id);
          this.#catalog.deleteWorkspace(record.id);
        }
        this.#approvals.forget(id);
        this.#catalog.deleteProject(id);
      });
      for (const record of records) {
        this.#environments.delete(record.id);
        this.#checkouts.delete(record.id);
      }
      this.#emitChange();
      return folders.flat().map((folder) => displayPath(folder, this.#options.home));
    } finally {
      for (const record of records) this.#closing.delete(record.id);
    }
  }

  async workspaces(): Promise<WorkspaceInfo[]> {
    const fingerprints = new Map<ProjectId, string | null>();
    for (const project of this.#catalog.projects()) {
      const recipe = await this.#approvedRecipe(project).catch(() => undefined);
      fingerprints.set(
        project.id,
        recipe && !('kind' in recipe) ? setupFingerprintOf(recipe) : null,
      );
    }
    return this.#catalog
      .workspaces()
      .map((record) => this.#workspaceInfo(record, fingerprints.get(record.projectId) ?? null));
  }

  /** Local branches, the one committed to last first, with the folder that has each checked out. */
  async branches(projectId: ProjectId): Promise<BranchInfo[]> {
    const project = this.#project(projectId);
    if (await isGone(project.root)) throw new WorkspaceError(this.#goneMessage(project));
    const env = await this.#gitEnv;
    const listed = await listBranches(project.root, { env, limit: branchLimit });
    const holderOf = await this.#holders(project, env);
    return listed.map(({ name, commit, worktree }) => ({
      name,
      commit: commit.slice(0, 7),
      holder: worktree === undefined ? null : holderOf(worktree),
    }));
  }

  async #holders(
    project: ProjectRecord,
    env: NodeJS.ProcessEnv,
  ): Promise<(worktree: string) => BranchHolder> {
    // A vanished folder is matched by its parent's real path, as Git listed it when added.
    const listedAs = (path: string) =>
      realpath(path).catch(async () =>
        join(await realpath(dirname(path)).catch(() => dirname(path)), basename(path)),
      );
    const workspaces = new Map<string, NonNullable<BranchHolder['workspace']>>();
    for (const record of this.#catalog.workspaces()) {
      workspaces.set(await listedAs(record.path), {
        name: record.name,
        archived: record.archivedAt !== null,
      });
    }
    const prunable = new Set(
      (await listWorktrees(project.root, env))
        .filter((entry) => entry.prunable)
        .map((entry) => entry.path),
    );
    return (worktree) => ({
      displayPath: displayPath(worktree, this.#options.home),
      workspace: workspaces.get(worktree) ?? null,
      gone: prunable.has(worktree),
    });
  }

  async #freeBranch(project: ProjectRecord, name: string, env: NodeJS.ProcessEnv): Promise<string> {
    const branch = await findBranch(project.root, name, { env });
    if (!branch) throw new WorkspaceError(`${project.name} has no branch named ${name}.`);
    if (branch.aliasOf !== undefined) {
      const own = branchName(branch.aliasOf);
      throw new WorkspaceError(
        `${name} is another name for ${own}. Start the workspace on ${own}.`,
      );
    }
    if (branch.worktree !== undefined) {
      const holderOf = await this.#holders(project, env);
      throw new WorkspaceError(branchRefusals.checkedOut(name, holderOf(branch.worktree)));
    }
    return branch.commit;
  }

  /** Which of the name, branch or folder is taken, and the way out. */
  #takenMessage(project: ProjectRecord, record: WorkspaceRecord, existing: boolean): string {
    const others = this.#catalog.workspaces();
    const siblings = others.filter((other) => other.projectId === record.projectId);
    const onBranch = siblings.find((other) => other.branch === record.branch);
    const inFolder = others.find((other) => other.path === record.path);
    const folder = displayPath(record.path, this.#options.home);
    const folderTaken = `${inFolder?.name ?? 'Another workspace'} has the folder ${folder}. ${rename}`;
    if (!existing) {
      // A renamed workspace keeps its branch and folder, so its name no longer says it holds them.
      const renamed = (other: WorkspaceRecord) => workspaceSlug(other.name) !== record.branch;
      if (onBranch && renamed(onBranch)) {
        return `${onBranch.name} already uses the branch ${record.branch} in ${project.name}. ${rename}`;
      }
      if (!onBranch && inFolder && renamed(inFolder)) return folderTaken;
      return `A workspace named ${record.branch} already exists in ${project.name}. ${rename}`;
    }
    if (siblings.some((other) => other.name === record.name)) {
      return `${nameRefusals.taken(project.name, record.name)} ${rename}`;
    }
    if (onBranch) {
      const checkout = this.#checkouts.get(onBranch.id);
      const wayOut =
        checkout && isForgettable(checkout)
          ? `Its folder is gone. ${forgetting({ name: onBranch.name, archived: onBranch.archivedAt !== null })} to free the branch.`
          : 'Choose another branch.';
      return `${onBranch.name} was created on the branch ${record.branch}, and a branch has one workspace. ${wayOut}`;
    }
    return folderTaken;
  }

  /**
   * Steps: the record (reserving name, branch and path), the port lease, the worktree. A failed
   * step undoes those before it. With `existing`, the workspace takes that local branch as it is.
   * `base` is a commit as `cwd`'s checkout names it, instead of the project's HEAD.
   * `numbered` takes the first of `name`, `name 2`, `name 3`… that is free.
   */
  async createWorkspace(
    projectId: ProjectId,
    name: string,
    existing?: string,
    base?: { readonly ref: string; readonly cwd: string },
    numbered = false,
  ): Promise<WorkspaceInfo> {
    const project = this.#project(projectId);
    const trimmed = name.trim();
    if (!workspaceSlug(trimmed)) {
      throw new WorkspaceError('A workspace name needs at least one letter or digit.');
    }
    if (await isGone(project.root)) throw new WorkspaceError(this.#goneMessage(project));
    const env = await this.#gitEnv;
    const baseCommit =
      existing === undefined
        ? await this.#commit(base?.ref ?? 'HEAD', base?.cwd ?? project.root, env)
        : await this.#freeBranch(project, existing, env);
    const attempts = numbered && existing === undefined ? numberedLimit : 1;
    const baseSlug = workspaceSlug(trimmed);
    for (let index = 0; index < attempts; index++) {
      const last = index === attempts - 1;
      const each =
        index === 0 ? trimmed : `${trimmed.slice(0, workspaceNameLimit - 4)} ${index + 1}`;
      const slug =
        index === 0 ? baseSlug : `${baseSlug.slice(0, 50).replace(/[-.]+$/, '')}-${index + 1}`;
      const record: WorkspaceRecord = {
        id: randomUUID() as WorkspaceId,
        projectId,
        name: each,
        branch: existing ?? slug,
        path: join(this.#options.workspacesRoot, project.name, slug),
        baseCommit,
        createdAt: Date.now(),
        archivedAt: null,
        setupFingerprint: null,
      };
      // The project may have been forgotten while Git was asked for its commit.
      this.#project(projectId);
      if (!this.#catalog.insertWorkspace(record)) {
        if (!last) continue;
        throw new WorkspaceError(this.#takenMessage(project, record, existing !== undefined));
      }
      this.#creating.add(record.id);
      try {
        await this.#leases.allocate(record.id);
        await addWorktree(
          project.root,
          record.path,
          record.branch,
          existing === undefined ? { base: baseCommit, env } : { existing: true, env },
        );
        this.#checkouts.set(record.id, { kind: 'ready', branch: record.branch });
      } catch (error) {
        this.#leases.release(record.id);
        this.#catalog.deleteWorkspace(record.id);
        const message = errorMessage(error);
        if (!(error instanceof AlreadyExists)) throw new WorkspaceError(message, { cause: error });
        if (!last) continue;
        const wayOut =
          error.taken === 'free-branch'
            ? 'Give the workspace another name, or start it on that branch.'
            : rename;
        throw new WorkspaceError(`${message}. ${wayOut}`, { cause: error });
      } finally {
        this.#creating.delete(record.id);
      }
      this.#emitChange();
      void this.start(record.id).catch((error: unknown) => {
        console.error(`[workspace] ${record.name} did not start`, error);
      });
      return this.#workspaceInfo(record, null);
    }
    throw new Error('unreachable: the last name either returns or throws');
  }

  /** Changes the label only: the branch and folder keep their names. */
  rename(id: WorkspaceId, name: string): void {
    const record = this.#record(id);
    const trimmed = name.trim();
    if (trimmed === record.name) return;
    if (trimmed === '') throw new WorkspaceError(nameRefusals.empty);
    if (!this.#catalog.renameWorkspace(id, trimmed)) {
      throw new WorkspaceError(nameRefusals.taken(this.#project(record.projectId).name, trimmed));
    }
    this.#emitChange();
  }

  move(id: WorkspaceId, towards: 'start' | 'end'): void {
    const record = this.#record(id);
    if (record.archivedAt !== null) throw new WorkspaceError(`${record.name} is archived.`);
    if (this.#catalog.moveWorkspace(id, towards)) this.#emitChange();
  }

  async setup(id: WorkspaceId): Promise<SetupResult | Refusal> {
    const { project } = this.#active(id);
    const recipe = await this.#approvedRecipe(project);
    if ('kind' in recipe) return this.#refused(recipe);
    const environment = await this.#environment(id);
    await this.#takeKept(id, environment);
    // Checked again, so a stop that an archive or forget queued meanwhile comes after the call.
    const { record } = this.#active(id);
    const result = await environment.setup(recipe);
    if (result.kind === 'service-running') {
      throw new WorkspaceError(`${record.name}'s service is running. Stop it, then run setup.`);
    }
    return result;
  }

  /** Runs setup first when the workspace was never prepared for this recipe's setup and files. */
  async start(id: WorkspaceId): Promise<StartResult | Refusal> {
    const { project } = this.#active(id);
    const recipe = await this.#approvedRecipe(project);
    if ('kind' in recipe) return this.#refused(recipe);
    const environment = await this.#environment(id);
    await this.#takeKept(id, environment);
    const { record } = this.#active(id);
    const setupFirst = record.setupFingerprint !== setupFingerprintOf(recipe);
    return environment.start(recipe, { setupFirst });
  }

  async stop(id: WorkspaceId): Promise<StopResult> {
    const kept = this.#kept.get(id);
    if (kept) await this.#stopKept(id, kept);
    const environment = this.#environments.get(id);
    return environment ? environment.stop() : { kind: 'stopped', escalated: false };
  }

  /** For actions that drop the environment, which is what keeps reporting ports held by leftovers. */
  async #stopCompletely(id: WorkspaceId, retry: string): Promise<StopResult> {
    const stopped = await this.stop(id);
    if (stopped.kind === 'ports-still-bound') {
      const ports = stopped.ports.join(', ');
      throw new WorkspaceError(
        `Processes the service left behind still hold port${stopped.ports.length === 1 ? '' : 's'} ${ports}. End them, then ${retry} again.`,
      );
    }
    return stopped;
  }

  /** `afterArchive` runs only once archived: a refused archive keeps everything earlier runs left. */
  async archive(id: WorkspaceId, afterArchive?: () => void): Promise<StopResult> {
    this.#record(id);
    return this.#closingAs(id, 'archived', async () => {
      const stopped = await this.#stopCompletely(id, 'archive the workspace');
      this.#catalog.setArchived(id, Date.now());
      this.#emitChange();
      afterArchive?.();
      return stopped;
    });
  }

  restore(id: WorkspaceId): void {
    this.#record(id);
    this.#catalog.setArchived(id, null);
    this.#emitChange();
  }

  /** For a missing or incomplete checkout. Removes nothing but the workspace's own folder, if empty. */
  async forget(id: WorkspaceId, beforeRemoval?: () => void): Promise<void> {
    const record = this.#record(id);
    const checkout = this.#checkouts.get(id) ?? { kind: 'unknown' };
    if (checkout.kind === 'ready') {
      throw new WorkspaceError(`${record.name} still has its checkout; archive it instead.`);
    }
    if (!isForgettable(checkout)) {
      throw new WorkspaceError(
        `Disnodo could not check ${record.name}'s folder yet, so it cannot tell whether forgetting it is safe.`,
      );
    }
    await this.#closingAs(id, 'forgotten', async () => {
      await this.#stopCompletely(id, 'forget the workspace');
      beforeRemoval?.();
      this.#environments.delete(id);
      await rmdir(record.path).catch(() => undefined);
      this.#leases.release(id);
      this.#catalog.deleteWorkspace(id);
      this.#checkouts.delete(id);
      this.#emitChange();
    });
  }

  /** What deleting would remove. Jobs are the bridge's to add. */
  async removal(id: WorkspaceId): Promise<Omit<Removal, 'jobs'>> {
    const { record, project } = this.#deletable(id);
    const entry = await this.#worktreeEntry(record, project);
    return { ...(await this.#changeState(record.path)), locked: entry.locked ?? null };
  }

  /**
   * Deletes the worktree folder; the branch stays. Uncommitted changes refuse it unless `discard`
   * is the fingerprint `removal` gave for the changes the user saw, and they are unchanged once
   * `beforeRemoval` has stopped the workspace's programs. Never deletes a locked worktree, nor a
   * folder Git does not list as a worktree of the project.
   */
  async remove(
    id: WorkspaceId,
    discard: string | null,
    beforeRemoval?: () => void | Promise<void>,
  ): Promise<void> {
    const { record, project } = this.#deletable(id);
    await this.#closingAs(id, 'deleted', async () => {
      const entry = await this.#worktreeEntry(record, project);
      if (entry.locked !== undefined) {
        throw new WorkspaceError(
          `Git has ${record.name}'s worktree locked${entry.locked ? `: ${entry.locked}` : ''}. Unlock it with git worktree unlock, then delete it again.`,
        );
      }
      const seen = await this.#changeState(record.path);
      if (seen.changes.length > 0 && discard === null) {
        throw new WorkspaceError(
          `${record.name} has uncommitted changes, so it was not deleted: ${seen.changes.join(', ')}.`,
        );
      }
      const movedOn = new WorkspaceError(
        `${record.name}'s changes moved on since you looked, so nothing was deleted. Look again before deleting it.`,
      );
      if (discard !== null && discard !== seen.fingerprint) throw movedOn;
      // Terminals end first: a server in one may hold the ports.
      await beforeRemoval?.();
      await this.#stopCompletely(id, 'delete the workspace');
      this.#environments.delete(id);
      // The stopped programs may have written more since the user looked.
      const { changes, fingerprint } = await this.#changeState(record.path);
      if (fingerprint !== seen.fingerprint) throw movedOn;
      // The one force: only the changes the user was shown and chose to lose.
      // eslint-disable-next-line no-restricted-syntax
      const force = changes.length > 0 ? ['--force'] : [];
      try {
        await git(['worktree', 'remove', ...force, entry.path], {
          cwd: project.root,
          env: await this.#gitEnv,
          timeoutMs: 120_000,
        });
      } catch (error) {
        await this.refresh();
        throw new WorkspaceError(errorMessage(error));
      }
      this.#leases.release(id);
      this.#catalog.deleteWorkspace(id);
      this.#checkouts.delete(id);
      this.#emitChange();
    });
  }

  #deletable(id: WorkspaceId): { record: WorkspaceRecord; project: ProjectRecord } {
    const record = this.#record(id);
    if (this.#checkouts.get(id)?.kind !== 'ready') {
      throw new WorkspaceError(
        `${record.name} has no checkout to delete. ${forgetting({ name: record.name, archived: record.archivedAt !== null })} instead.`,
      );
    }
    return { record, project: this.#project(record.projectId) };
  }

  /** Deletion acts on no folder Git does not list. */
  async #worktreeEntry(record: WorkspaceRecord, project: ProjectRecord): Promise<WorktreeEntry> {
    const worktrees = await listWorktrees(project.root, await this.#gitEnv);
    const path = await realpath(record.path);
    const entry = worktrees.find((found) => found.path === path);
    if (!entry || entry.path === project.root) {
      throw new WorkspaceError(
        `Git does not list ${record.path} as a worktree of ${project.name}, so Disnodo will not delete it.`,
      );
    }
    return entry;
  }

  /** Uncommitted changes as `XY path`, fingerprinted with their contents so a further edit shows. */
  async #changeState(path: string): Promise<{ changes: string[]; fingerprint: string }> {
    const output = await git(['status', '--porcelain=v1', '-z', '--untracked-files=all'], {
      cwd: path,
      env: await this.#gitEnv,
    });
    const changes: string[] = [];
    const fields = output.split('\0');
    for (let index = 0; index < fields.length; index++) {
      const field = fields[index] ?? '';
      if (field === '') continue;
      changes.push(field);
      // A rename or copy is followed by the path it came from.
      if (field.startsWith('R') || field.startsWith('C')) index++;
    }
    const hash = createHash('sha256');
    for (const change of changes) {
      hash.update(`${change}\0${await contentFingerprint(join(path, change.slice(3)))}\0`);
    }
    return { changes, fingerprint: hash.digest('hex') };
  }

  async #commit(ref: string, cwd: string, env: NodeJS.ProcessEnv): Promise<string> {
    try {
      return (await git(['rev-parse', '--verify', `${ref}^{commit}`], { cwd, env })).trim();
    } catch (error) {
      throw new WorkspaceError(`${ref} names no commit in ${cwd}.`, { cause: error });
    }
  }

  async #closingAs<T>(id: WorkspaceId, closing: Closing, close: () => Promise<T>): Promise<T> {
    const already = this.#closing.get(id);
    if (already) throw new WorkspaceError(`${this.#record(id).name} is being ${already}.`);
    this.#closing.set(id, closing);
    try {
      return await close();
    } finally {
      this.#closing.delete(id);
    }
  }

  /** Synchronous, so the preview follows at once. */
  environmentState(id: WorkspaceId): EnvironmentState {
    return this.#environments.get(id)?.state ?? { phase: 'idle' };
  }

  output(id: WorkspaceId, since: number): OutputSlice {
    return this.#environments.get(id)?.output(since) ?? { start: 0, end: 0, text: '' };
  }

  async changes(id: WorkspaceId): Promise<WorkspaceChanges> {
    return workspaceChanges(await this.#changeOptions(id));
  }

  async commits(id: WorkspaceId): Promise<WorkspaceCommits> {
    return workspaceCommits(await this.#changeOptions(id));
  }

  async shipState(id: WorkspaceId): Promise<ShipState> {
    return shipState(await this.#changeOptions(id));
  }

  async ship(id: WorkspaceId, message: string | null): Promise<ShipState> {
    return ship(await this.#changeOptions(id), message);
  }

  async pullRequestFailures(id: WorkspaceId): Promise<PullRequestFailures> {
    return pullRequestFailures(await this.#changeOptions(id));
  }

  async pullRequestReview(id: WorkspaceId): Promise<PullRequestReview> {
    return pullRequestReview(await this.#changeOptions(id));
  }

  async files(id: WorkspaceId): Promise<WorkspaceFiles> {
    return listFiles(this.checkoutPath(id), await this.#gitEnv);
  }

  async readFile(id: WorkspaceId, path: string): Promise<FileContent> {
    return readWorkspaceFile(this.checkoutPath(id), path);
  }

  /** Refused if the file changed on disk since `version` was read. */
  async writeFile(id: WorkspaceId, path: string, text: string, version: string): Promise<FileSave> {
    return writeWorkspaceFile(this.checkoutPath(id), path, text, version);
  }

  async discardFile(id: WorkspaceId, path: string): Promise<void> {
    await discardFile(await this.#changeOptions(id), path);
  }

  async changeSummary(id: WorkspaceId): Promise<ChangeSummary> {
    return changeSummary(await this.#changeOptions(id));
  }

  async changeSummaries(): Promise<Partial<Record<WorkspaceId, ChangeSummary>>> {
    const summaries: Partial<Record<WorkspaceId, ChangeSummary>> = {};
    const active = this.#catalog
      .workspaces()
      .filter(
        (record) => record.archivedAt === null && this.#checkouts.get(record.id)?.kind === 'ready',
      );
    await Promise.all(
      active.map(async (record) => {
        try {
          summaries[record.id] = await changeSummary(await this.#changeOptions(record.id));
        } catch {
          // A checkout Git cannot read right now shows no count; the next poll tries again.
        }
      }),
    );
    return summaries;
  }

  /** One `gh` call per project; a project `gh` cannot reach shows none. */
  async pullRequests(): Promise<Partial<Record<WorkspaceId, PullRequestInfo>>> {
    const found: Partial<Record<WorkspaceId, PullRequestInfo>> = {};
    const byProject = new Map<ProjectId, { id: WorkspaceId; branch: string }[]>();
    for (const record of this.#catalog.workspaces()) {
      const checkout = this.#checkouts.get(record.id);
      if (record.archivedAt !== null || checkout?.kind !== 'ready' || !checkout.branch) continue;
      const list = byProject.get(record.projectId) ?? [];
      list.push({ id: record.id, branch: checkout.branch });
      byProject.set(record.projectId, list);
    }
    const env = await this.#gitEnv;
    await Promise.all(
      [...byProject].map(async ([projectId, workspaces]) => {
        try {
          const prs = await pullRequestsByBranch({ cwd: this.#project(projectId).root, env });
          for (const { id, branch } of workspaces) {
            const pr = prs.get(branch);
            if (pr) found[id] = pr;
          }
        } catch {
          // No gh, no GitHub remote or no network: the rows show no pull request.
        }
      }),
    );
    return found;
  }

  async #changeOptions(id: WorkspaceId) {
    const { record, project } = this.#active(id);
    const env = await this.#gitEnv;
    const base = await currentBase(project.root, env).catch(() => record.baseCommit);
    return { cwd: record.path, base, fallback: record.baseCommit, env };
  }

  checkoutPath(id: WorkspaceId): string {
    const record = this.#record(id);
    if (record.archivedAt !== null) throw new WorkspaceError(`${record.name} is archived.`);
    const closing = this.#closing.get(id);
    if (closing) throw new WorkspaceError(`${record.name} is being ${closing}.`);
    if (this.#checkouts.get(id)?.kind !== 'ready') {
      throw new WorkspaceError(`${record.name} has no checkout at ${record.path}.`);
    }
    return record.path;
  }

  /** Without `stopAll`, services the persistent runtime keeps running are left running. */
  async shutdown({ stopAll = true }: { stopAll?: boolean } = {}): Promise<void> {
    const kept = [...this.#kept.entries()];
    this.#kept.clear();
    if (stopAll) await Promise.allSettled(kept.map(([id, entry]) => this.#stopKept(id, entry)));
    const environments = [...this.#environments.values()].filter(
      (environment) => stopAll || !environment.service?.persistent,
    );
    this.#changeListeners.clear();
    this.#outputListeners.clear();
    await Promise.allSettled(environments.map((environment) => environment.stop()));
  }

  /** A kept service nothing would show or stop (workspace gone, archived, closing, or another service there) is stopped. */
  async adoptServices(
    services: readonly { readonly workspaceId: WorkspaceId; readonly service: ServiceProcess }[],
  ): Promise<void> {
    const waiting = services.flatMap(({ workspaceId, service }) => {
      if (this.#kept.has(workspaceId)) {
        void this.#release(service);
        return [];
      }
      const kept: KeptService = { service };
      this.#kept.set(workspaceId, kept);
      return [{ workspaceId, kept }];
    });
    await Promise.all(
      waiting.map(async ({ workspaceId, kept }) => {
        const active =
          this.#catalog.workspace(workspaceId)?.archivedAt === null &&
          !this.#closing.has(workspaceId);
        if (!active) {
          await this.#releaseKept(workspaceId, kept);
          return;
        }
        const environment = await this.#environment(workspaceId).catch((error: unknown) => {
          console.error('[workspace] a kept service has no environment to show it', error);
        });
        if (environment) await this.#takeKept(workspaceId, environment);
        else await this.#releaseKept(workspaceId, kept);
      }),
    );
  }

  /** One that is not taken in is stopped, and stays waiting until a stop succeeds so a later one still reaches it. */
  async #takeKept(id: WorkspaceId, environment: WorkspaceEnvironment): Promise<void> {
    let kept = this.#kept.get(id);
    // A stop under way decides first; a service it failed to stop is still taken in.
    while (kept?.stopping) {
      await kept.stopping.catch(() => undefined);
      kept = this.#kept.get(id);
    }
    if (!kept) return;
    const active = this.#catalog.workspace(id)?.archivedAt === null && !this.#closing.has(id);
    if (!active || !environment.adopt(kept.service)) {
      await this.#releaseKept(id, kept);
      return;
    }
    this.#kept.delete(id);
    if (kept.service.exit) await this.#release(kept.service);
  }

  /** Every caller shares one stop and its failure, so none reports stopped while it still runs. */
  #stopKept(id: WorkspaceId, kept: KeptService): Promise<void> {
    kept.stopping ??= kept.service.stop().then(
      () => {
        if (this.#kept.get(id) === kept) this.#kept.delete(id);
      },
      (error: unknown) => {
        kept.stopping = undefined;
        throw error;
      },
    );
    return kept.stopping;
  }

  async #releaseKept(id: WorkspaceId, kept: KeptService): Promise<void> {
    if (this.#kept.get(id) !== kept) return;
    await this.#stopKept(id, kept).catch((error: unknown) => {
      console.error('[workspace] a kept service did not stop', error);
    });
  }

  /** Also how the runtime forgets a service that ended. */
  async #release(service: ServiceProcess): Promise<void> {
    await service.stop().catch((error: unknown) => {
      console.error('[workspace] a kept service did not stop', error);
    });
  }

  onChange(listener: () => void): () => void {
    this.#changeListeners.add(listener);
    return () => this.#changeListeners.delete(listener);
  }

  onOutput(listener: (id: WorkspaceId) => void): () => void {
    this.#outputListeners.add(listener);
    return () => this.#outputListeners.delete(listener);
  }

  async #environment(id: WorkspaceId): Promise<WorkspaceEnvironment> {
    const existing = this.#environments.get(id);
    if (existing) return existing;
    const record = this.#record(id);
    const project = this.#project(record.projectId);
    const lease = await this.#leases.allocate(id);
    const baseEnv = await this.#commandEnv;
    // Another call may have created it meanwhile.
    const raced = this.#environments.get(id);
    if (raced) return raced;
    const environment = new WorkspaceEnvironment({
      projectRoot: project.root,
      workspaceRoot: record.path,
      lease,
      baseEnv,
      startService: (spec) => (this.#options.startService?.() ?? startLocalService)(id, spec),
      onSetupReady: (recipe) => {
        this.#catalog.setSetupFingerprint(id, setupFingerprintOf(recipe));
        this.#emitChange();
      },
      onChange: () => {
        this.#emitChange();
      },
      onOutput: () => {
        for (const listener of this.#outputListeners) listener(id);
      },
    });
    this.#environments.set(id, environment);
    return environment;
  }

  async #projectInfo(project: ProjectRecord): Promise<ProjectInfo> {
    const env = await this.#gitEnv;
    const [{ recipe, revision }, base, gone, packageManager] = await Promise.all([
      this.#recipeStatus(project),
      currentBase(project.root, env).catch(() => ''),
      isGone(project.root),
      // On the PATH setup runs with, so the window warns before setup fails.
      this.#commandEnv.then((commandEnv) => missingPackageManager(project.root, commandEnv)),
    ]);
    return {
      id: project.id,
      name: project.name,
      gone,
      displayRoot: displayPath(project.root, this.#options.home),
      base,
      workspacesDisplayRoot: displayPath(
        join(this.#options.workspacesRoot, project.name),
        this.#options.home,
      ),
      recipe,
      recipeRevision: revision,
      missingPackageManager: packageManager,
    };
  }

  /** Reading never fails the project list. */
  async #recipeStatus(
    project: ProjectRecord,
  ): Promise<{ recipe: RecipeStatus; revision: RecipeRevision }> {
    try {
      const { revision, loaded } = await readRecipeFile(project.root);
      if (!loaded) {
        const suggestion = await suggestRecipe(project.root, await this.#gitEnv);
        return { recipe: { kind: 'missing', suggestion }, revision: null };
      }
      const recipe = draftOf(loaded.recipe);
      const { fingerprint } = loaded;
      if (this.#approvals.approved(project.id, loaded)) {
        return { recipe: { kind: 'approved', recipe, fingerprint }, revision };
      }
      const changed = this.#approvals.hasAny(project.id);
      return { recipe: { kind: 'unapproved', recipe, fingerprint, changed }, revision };
    } catch (error) {
      if (await isGone(project.root)) {
        return { recipe: { kind: 'invalid', error: this.#goneMessage(project) }, revision: null };
      }
      const revision = await recipeRevision(project.root).catch(() => null);
      return { recipe: { kind: 'invalid', error: errorMessage(error) }, revision };
    }
  }

  #goneMessage(project: ProjectRecord): string {
    const folder = displayPath(project.root, this.#options.home);
    return `The project folder ${folder} is gone. Move it back, or add the project from where it is now.`;
  }

  /** Read from disk at every call, so a recipe changed since approval never runs. */
  async #approvedRecipe(project: ProjectRecord): Promise<ApprovedRecipe | Refusal> {
    const { loaded } = await readRecipeFile(project.root);
    const approved = loaded && this.#approvals.approved(project.id, loaded);
    if (approved) return approved;
    return { kind: loaded ? 'needs-approval' : 'no-recipe' };
  }

  /** The recipe changed since the window last read it, so it must read it again. */
  #refused(refusal: Refusal): Refusal {
    this.#emitChange();
    return refusal;
  }

  #workspaceInfo(record: WorkspaceRecord, setupFingerprint: string | null): WorkspaceInfo {
    return {
      id: record.id,
      projectId: record.projectId,
      name: record.name,
      branch: record.branch,
      path: record.path,
      displayPath: displayPath(record.path, this.#options.home),
      archived: record.archivedAt !== null,
      checkout: this.#checkouts.get(record.id) ?? { kind: 'unknown' },
      ports: this.#leases.get(record.id)?.ports ?? [],
      prepared: setupFingerprint !== null && record.setupFingerprint === setupFingerprint,
      environment: this.environmentState(record.id),
    };
  }

  #project(id: ProjectId): ProjectRecord {
    const project = this.#catalog.project(id);
    if (!project) throw new WorkspaceError('That project is no longer in Disnodo.');
    return project;
  }

  #record(id: WorkspaceId): WorkspaceRecord {
    const record = this.#catalog.workspace(id);
    if (!record) throw new WorkspaceError('That workspace is no longer in Disnodo.');
    return record;
  }

  #active(id: WorkspaceId): { record: WorkspaceRecord; project: ProjectRecord } {
    this.checkoutPath(id);
    const record = this.#record(id);
    return { record, project: this.#project(record.projectId) };
  }

  #emitChange(): void {
    for (const listener of this.#changeListeners) listener();
  }
}

/** An unreadable folder, such as one without permission, may still be there, so it is not gone. */
function isGone(folder: string): Promise<boolean> {
  return stat(folder).then(
    () => false,
    (error: unknown) =>
      error instanceof Error &&
      'code' in error &&
      (error.code === 'ENOENT' || error.code === 'ENOTDIR'),
  );
}

async function contentFingerprint(path: string): Promise<string> {
  const stats = await lstat(path).catch(() => null);
  if (!stats) return 'missing';
  if (stats.isSymbolicLink()) return `link ${await readlink(path)}`;
  if (!stats.isFile()) return `other ${stats.mode}`;
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return `file ${stats.mode} ${hash.digest('hex')}`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function displayPath(path: string, home = homedir()): string {
  if (path === home) return '~';
  return path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}
