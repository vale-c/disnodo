import { isForgettable, type ProjectInfo, type WorkspaceInfo } from '@shared/workspace';

/**
 * What the user can do to a workspace, with the words every surface uses for it: the row's
 * menu, the palette and a button. The order here is the order they are listed in.
 */
export const workspaceActionTitles = {
  start: 'Start service',
  stop: 'Stop service',
  restart: 'Restart service',
  setup: 'Run setup again',
  rename: 'Rename workspace',
  'move-up': 'Move workspace up',
  'move-down': 'Move workspace down',
  reveal: 'Open workspace folder',
  'copy-path': 'Copy path',
  'copy-branch': 'Copy branch name',
  archive: 'Archive workspace',
  restore: 'Restore workspace',
  forget: 'Forget workspace',
} as const;

export type WorkspaceAction = keyof typeof workspaceActionTitles;

const workspaceActionOrder = Object.keys(workspaceActionTitles) as WorkspaceAction[];

/**
 * The actions a workspace offers as it is now. The one rule for when each is available.
 * `listed` is its project's workspaces that are not archived, in the order the sidebar lists them.
 */
export function workspaceActions(
  workspace: WorkspaceInfo,
  project: ProjectInfo | undefined,
  listed: readonly WorkspaceInfo[],
): WorkspaceAction[] {
  const place = listed.findIndex((other) => other.id === workspace.id);
  const hasFolder = workspace.checkout.kind === 'ready';
  const usable = hasFolder && !workspace.archived;
  const { phase } = workspace.environment;
  const running = phase === 'setting-up' || phase === 'running' || phase === 'stopping';
  const runCommand = project?.recipe.kind === 'approved' ? project.recipe.recipe.run : '';
  const offered: Record<WorkspaceAction, boolean> = {
    start: usable && !running && runCommand !== '',
    stop: usable && running,
    restart: usable && phase === 'running',
    setup: usable && !running,
    // An archived workspace has no place among the listed ones, and its group may be closed.
    rename: !workspace.archived,
    'move-up': place > 0,
    'move-down': place !== -1 && place < listed.length - 1,
    reveal: usable,
    // An archived workspace keeps its folder, and its path is how to reach it from outside.
    'copy-path': hasFolder,
    'copy-branch': true,
    archive: usable,
    restore: workspace.archived,
    forget: !workspace.archived && isForgettable(workspace.checkout),
  };
  return workspaceActionOrder.filter((action) => offered[action]);
}

/** What the rows of a project and of a session offer besides what their commands do. */
export const projectActionTitles = { forget: 'Forget project' } as const;
export const sessionActionTitles = { rename: 'Rename terminal' } as const;

/**
 * Whether the project can be forgotten: it has no workspaces, or its folder is gone. Only
 * Disnodo's records go, so nothing on disk decides it.
 */
export function isProjectForgettable(
  project: ProjectInfo,
  workspaces: readonly WorkspaceInfo[],
): boolean {
  return project.gone || !workspaces.some((workspace) => workspace.projectId === project.id);
}
