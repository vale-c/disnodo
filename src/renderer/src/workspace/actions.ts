import { editorIds, editorNames, type EditorChoice, type EditorId } from '@shared/editor';
import { isForgettable, type ProjectInfo, type WorkspaceInfo } from '@shared/workspace';
import { siblingAttempts } from './attempts';

/** Every workspace action with its title, in the order they are listed. */
export const workspaceActionTitles = {
  start: 'Run service',
  stop: 'Stop service',
  restart: 'Restart service',
  setup: 'Run setup again',
  rename: 'Rename workspace',
  'move-up': 'Move workspace up',
  'move-down': 'Move workspace down',
  reveal: 'Open workspace folder',
  'open-page': 'Open page in browser',
  'copy-path': 'Copy path',
  'copy-branch': 'Copy branch name',
  keep: 'Keep this attempt',
  archive: 'Archive workspace',
  restore: 'Restore workspace',
  forget: 'Forget workspace',
  delete: 'Delete workspace…',
} as const;

type NamedAction = keyof typeof workspaceActionTitles;
export type EditorAction = `open-in:${EditorId}`;
export type WorkspaceAction = NamedAction | EditorAction;

const workspaceActionOrder = Object.keys(workspaceActionTitles) as NamedAction[];

const editorActions = new Map(
  editorIds.map((id): [WorkspaceAction, EditorId] => [`open-in:${id}`, id]),
);

export function editorOf(action: WorkspaceAction): EditorId | undefined {
  return editorActions.get(action);
}

export function isEditorAction(action: WorkspaceAction): action is EditorAction {
  return editorActions.has(action);
}

export function workspaceActionTitle(action: WorkspaceAction): string {
  if (!isEditorAction(action)) return workspaceActionTitles[action];
  const editor = editorOf(action);
  return editor ? `Open in ${editorNames[editor]}` : '';
}

export const noEditors: EditorChoice = { found: [], chosen: null };

/** The chosen editor, or every one found while none is chosen; opening in one chooses it. */
function offeredEditors({ found, chosen }: EditorChoice): EditorId[] {
  return chosen === null ? found.map(({ id }) => id) : [chosen];
}

/** `listed` is the project's unarchived workspaces in sidebar order. */
export function workspaceActions(
  workspace: WorkspaceInfo,
  project: ProjectInfo | undefined,
  listed: readonly WorkspaceInfo[],
  editors: EditorChoice = noEditors,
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
    setup: usable && !running,
    rename: !workspace.archived,
    'move-up': place > 0,
    'move-down': place !== -1 && place < listed.length - 1,
    reveal: usable,
    'open-page':
      usable && workspace.environment.phase === 'running' && workspace.environment.page !== null,
    // An archived workspace keeps its folder.
    'copy-path': hasFolder,
    'copy-branch': true,
    keep: !workspace.archived && siblingAttempts(workspace, listed).length > 0,
    archive: usable,
    restore: workspace.archived,
    forget: !workspace.archived && isForgettable(workspace.checkout),
    delete: hasFolder,
  };
  return workspaceActionOrder
    .filter((action) => offered[action])
    .flatMap((action): WorkspaceAction[] =>
      action === 'reveal'
        ? [action, ...offeredEditors(editors).map((editor): EditorAction => `open-in:${editor}`)]
        : [action],
    );
}

/** Editors the palette offers as the new choice; none while nothing is chosen yet. */
export function editorChoices({ found, chosen }: EditorChoice): { id: EditorId; title: string }[] {
  if (chosen === null) return [];
  return found
    .filter(({ id }) => id !== chosen)
    .map(({ id, name }) => ({ id, title: `Use ${name} as the editor` }));
}

export const projectActionTitles = { forget: 'Forget project' } as const;
export const sessionActionTitles = { rename: 'Rename terminal' } as const;

export function isProjectForgettable(
  project: ProjectInfo,
  workspaces: readonly WorkspaceInfo[],
): boolean {
  return project.gone || !workspaces.some((workspace) => workspace.projectId === project.id);
}
