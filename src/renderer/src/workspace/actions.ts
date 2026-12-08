import { editorIds, editorNames, type EditorChoice, type EditorId } from '@shared/editor';
import { isForgettable, type ProjectInfo, type WorkspaceInfo } from '@shared/workspace';
import { siblingAttempts } from './attempts';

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
/** Opening the workspace's folder in one editor. Its title names the editor. */
export type EditorAction = `open-in:${EditorId}`;
export type WorkspaceAction = NamedAction | EditorAction;

const workspaceActionOrder = Object.keys(workspaceActionTitles) as NamedAction[];

const editorActions = new Map(
  editorIds.map((id): [WorkspaceAction, EditorId] => [`open-in:${id}`, id]),
);

/** The editor an action opens the folder in, when that is what it does. */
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

/** What is known before the runtime has looked. */
export const noEditors: EditorChoice = { found: [], chosen: null };

/**
 * The editors a workspace's folder is offered in: the chosen one, or every one found while
 * none is chosen. Opening in one is what chooses it.
 */
function offeredEditors({ found, chosen }: EditorChoice): EditorId[] {
  return chosen === null ? found.map(({ id }) => id) : [chosen];
}

/**
 * The actions a workspace offers as it is now. The one rule for when each is available.
 * `listed` is its project's workspaces that are not archived, in the order the sidebar lists them.
 */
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
    // An archived workspace has no place among the listed ones, and its group may be closed.
    rename: !workspace.archived,
    'move-up': place > 0,
    'move-down': place !== -1 && place < listed.length - 1,
    reveal: usable,
    'open-page':
      usable && workspace.environment.phase === 'running' && workspace.environment.page !== null,
    // An archived workspace keeps its folder, and its path is how to reach it from outside.
    'copy-path': hasFolder,
    'copy-branch': true,
    // The other attempts at its task are archived, so they keep every file.
    keep: !workspace.archived && siblingAttempts(workspace, listed).length > 0,
    archive: usable,
    restore: workspace.archived,
    forget: !workspace.archived && isForgettable(workspace.checkout),
    delete: hasFolder,
  };
  return workspaceActionOrder
    .filter((action) => offered[action])
    .flatMap((action): WorkspaceAction[] =>
      // The editors come after the folder they open.
      action === 'reveal'
        ? [action, ...offeredEditors(editors).map((editor): EditorAction => `open-in:${editor}`)]
        : [action],
    );
}

/**
 * The editors the palette offers to make the choice, by the words it offers them in. While
 * none is chosen there is nothing to change: opening a workspace in one chooses it.
 */
export function editorChoices({ found, chosen }: EditorChoice): { id: EditorId; title: string }[] {
  if (chosen === null) return [];
  return found
    .filter(({ id }) => id !== chosen)
    .map(({ id, name }) => ({ id, title: `Use ${name} as the editor` }));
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
