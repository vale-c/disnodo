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
  reveal: 'Open workspace folder',
  'copy-path': 'Copy path',
  'copy-branch': 'Copy branch name',
  archive: 'Archive workspace',
  restore: 'Restore workspace',
  forget: 'Forget workspace',
} as const;

export type WorkspaceAction = keyof typeof workspaceActionTitles;

const workspaceActionOrder = Object.keys(workspaceActionTitles) as WorkspaceAction[];

/** The actions a workspace offers as it is now. The one rule for when each is available. */
export function workspaceActions(
  workspace: WorkspaceInfo,
  project: ProjectInfo | undefined,
): WorkspaceAction[] {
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
