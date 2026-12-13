import { editorNames, type EditorAvailability, type EditorId } from '@shared/editor';
import { isForgettable, type ProjectInfo, type WorkspaceInfo } from '@shared/workspace';

export const workspaceActionTitles = {
  start: 'Run service',
  stop: 'Stop service',
  restart: 'Restart service',
  setup: 'Run setup again',
  rename: 'Rename task',
  'move-up': 'Move task up',
  'move-down': 'Move task down',
  'move-to-project': 'Move to project',
  reveal: 'Open task folder',
  'open-page': 'Open page in browser',
  'copy-path': 'Copy path',
  'copy-branch': 'Copy branch name',
  archive: 'Archive task',
  restore: 'Restore task',
  forget: 'Forget task',
  delete: 'Delete task…',
} as const;

type NamedAction = keyof typeof workspaceActionTitles;
type EditorAction =
  | { id: 'open-editor'; title: string; editor: EditorId }
  | { id: 'pick-editor'; title: string; options: readonly EditorId[] };
export type WorkspaceAction = NamedAction | EditorAction;
export type WorkspaceActionId = NamedAction | EditorAction['id'];

const workspaceActionOrder = Object.keys(workspaceActionTitles) as NamedAction[];

function editorActions({ found, preferred }: EditorAvailability): EditorAction[] {
  const editor = preferred ?? (found.length === 1 ? found[0] : undefined);
  const actions: EditorAction[] = [];
  if (editor) actions.push({ id: 'open-editor', title: `Open in ${editorNames[editor]}`, editor });
  if (found.length > 1) {
    actions.push({
      id: 'pick-editor',
      title: editor ? 'Open in another editor…' : 'Open in editor…',
      options: found.filter((id) => id !== editor),
    });
  }
  return actions;
}

/** `listed` is the project's unarchived workspaces in sidebar order. */
export function workspaceActions(
  workspace: WorkspaceInfo,
  project: ProjectInfo | undefined,
  listed: readonly WorkspaceInfo[],
  editors: EditorAvailability = { found: [], preferred: null },
  hasDestination = false,
): WorkspaceAction[] {
  const place = listed.findIndex((other) => other.id === workspace.id);
  const hasFolder = workspace.checkout.kind === 'ready';
  const usable = hasFolder && !workspace.archived;
  const { phase } = workspace.environment;
  const running = phase === 'setting-up' || phase === 'running' || phase === 'stopping';
  const runCommand = project?.recipe.kind === 'approved' ? project.recipe.recipe.run : '';
  const offered: Record<NamedAction, boolean> = {
    start: usable && !running && runCommand !== '',
    stop: usable && running,
    restart: usable && phase === 'running',
    setup: usable && !running && workspace.projectId !== null,
    rename: !workspace.archived,
    'move-up': place > 0,
    'move-down': place !== -1 && place < listed.length - 1,
    'move-to-project': usable && workspace.projectId === null && hasDestination,
    reveal: usable,
    'open-page':
      usable && workspace.environment.phase === 'running' && workspace.environment.page !== null,
    // An archived workspace keeps its folder.
    'copy-path': hasFolder,
    'copy-branch': workspace.projectId !== null,
    archive: usable,
    restore: workspace.archived,
    forget:
      workspace.projectId === null || (!workspace.archived && isForgettable(workspace.checkout)),
    delete: hasFolder && workspace.projectId !== null,
  };
  return workspaceActionOrder
    .filter((action) => offered[action])
    .flatMap((action): WorkspaceAction[] =>
      action === 'reveal' ? [action, ...editorActions(editors)] : [action],
    );
}

export const projectActionTitles = { forget: 'Forget project' } as const;
export const sessionActionTitles = { rename: 'Rename terminal', handoff: 'Hand off to…' } as const;
export type SessionAction = keyof typeof sessionActionTitles | 'close';

export function isProjectForgettable(
  project: ProjectInfo,
  workspaces: readonly WorkspaceInfo[],
): boolean {
  return project.gone || !workspaces.some((workspace) => workspace.projectId === project.id);
}
