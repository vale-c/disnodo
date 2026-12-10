import { branchNameFor, type BranchInfo, type WorkspaceInfo } from '@shared/workspace';
import { filterByQuery } from '../shell/palette-filter';

/** Where a new workspace's checkout comes from. `from` is a ref; the project's checkout when absent. */
export type Destination =
  | {
      readonly kind: 'new';
      readonly branch?: string | undefined;
      readonly from?: string | undefined;
    }
  | { readonly kind: 'existing'; readonly branch: string };

export type Row =
  | { readonly kind: 'create'; readonly branch: string | undefined }
  | { readonly kind: 'workspace'; readonly workspace: WorkspaceInfo }
  /** `blocked` says why it cannot be checked out; it can still be branched from. */
  | { readonly kind: 'branch'; readonly branch: BranchInfo; readonly blocked?: string };

const shownWorkspaces = 5;
const shownBranches = 60;

/** The picker's rows for what was typed: a new branch first unless the name is taken, then matches. */
export function pickerRows(
  query: string,
  branches: readonly BranchInfo[],
  workspaces: readonly WorkspaceInfo[],
): Row[] {
  const typed = branchNameFor(query);
  const held = new Set(workspaces.map((workspace) => workspace.branch));
  // A branch a workspace holds is listed as that workspace.
  const listed = branches.filter((branch) => !held.has(branch.name) && !branch.holder?.workspace);
  const someWorkspaces = filterByQuery(
    query.trim() === '' ? workspaces.filter((workspace) => !workspace.archived) : workspaces,
    query,
    (workspace) => `${workspace.name} ${workspace.branch}`,
  ).slice(0, shownWorkspaces);
  const someBranches = filterByQuery(listed, query, (branch) => branch.name).slice(
    0,
    shownBranches,
  );

  const exactWorkspace = workspaces.find((workspace) => workspace.branch === typed);
  const exactBranch = branches.find((branch) => branch.remote === null && branch.name === typed);
  const workspaceRows: Row[] = withFirst(someWorkspaces, exactWorkspace).map((workspace) => ({
    kind: 'workspace',
    workspace,
  }));
  const branchRows: Row[] = withFirst(someBranches, exactBranch).map((branch) =>
    branch.holder
      ? { kind: 'branch', branch, blocked: `Checked out in ${branch.holder.displayPath}` }
      : { kind: 'branch', branch },
  );
  const taken = exactWorkspace !== undefined || exactBranch !== undefined;
  return [
    ...(taken ? [] : [{ kind: 'create', branch: typed || undefined } as const]),
    ...(exactBranch && !exactWorkspace
      ? [...branchRows, ...workspaceRows]
      : [...workspaceRows, ...branchRows]),
  ];
}

function withFirst<T>(items: readonly T[], first: T | undefined): T[] {
  return first === undefined ? [...items] : [first, ...items.filter((item) => item !== first)];
}

/** The local branch a remote-tracking one is checked out as: `origin/fix` → `fix`. */
export const localName = (branch: BranchInfo) =>
  branch.remote === null ? branch.name : branch.name.slice(branch.remote.length + 1);

/** One branch per attempt: `fix`, `fix-2`…, past every name already taken. */
export function attemptBranches(branch: string, count: number, taken: ReadonlySet<string>) {
  const names: string[] = [];
  for (let number = 1; names.length < count; number++) {
    const name = number === 1 ? branch : `${branch}-${String(number)}`;
    if (!taken.has(name)) names.push(name);
  }
  return names;
}

const units: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 24 * 3600_000],
  ['month', 30 * 24 * 3600_000],
  ['week', 7 * 24 * 3600_000],
  ['day', 24 * 3600_000],
  ['hour', 3600_000],
  ['minute', 60_000],
];
const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto', style: 'narrow' });

export function ago(date: number, now = Date.now()): string {
  const elapsed = now - date;
  for (const [unit, size] of units) {
    if (elapsed >= size) return relative.format(-Math.floor(elapsed / size), unit);
  }
  return 'just now';
}
