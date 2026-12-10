import { BrowserWindow, dialog, shell, type WebContents } from 'electron';
import { z } from 'zod';
import type { TerminalHost } from '../core/terminal/terminal-host';
import { availableAgents } from '../core/agents/agents';
import { diagnoseProviders } from '../core/agents/diagnostics';
import { availableEditors, chosenEditor, openFolder } from '../core/editors/editors';
import type { Preferences } from '../core/storage/preferences';
import { WorkspaceError } from '../core/workspace/errors';
import type { Refusal, WorkspaceManager } from '../core/workspace/manager';
import type { SetupResult, StartResult } from '../core/environment/environment';
import type { ProviderReport } from '@shared/agents';
import { editorIds, editorNames, type EditorChoice } from '@shared/editor';
import { channels, type StartOutcome } from '@shared/ipc';
import {
  workspaceNameLimit,
  type ProjectId,
  type ProjectInfo,
  type WorkspaceId,
} from '@shared/workspace';
import { openInBrowser } from './browser';
import { confirmEnding } from './confirmation';
import { attempt, broadcast, coalesce, type IpcRouter } from './ipc';
import type { TerminalBridge } from './terminal-bridge';

const workspaceId = z.uuid().transform((id) => id as WorkspaceId);
const projectId = z.uuid().transform((id) => id as ProjectId);
const fingerprint = z.string().regex(/^[0-9a-f]{64}$/);
const command = z.string().max(4_096);
// Never a command or a file.
const editor = z.enum(editorIds);

const schemas = {
  none: z.undefined(),
  diagnose: z
    .object({ again: z.boolean() })
    .optional()
    .transform((request) => ({ again: request?.again ?? false })),
  workspace: z.object({ id: workspaceId }),
  ship: z.object({ id: workspaceId, message: z.string().max(20_000).nullable() }),
  // The manager refuses a path that leaves the checkout.
  file: z.object({ id: workspaceId, path: z.string().min(1).max(4_096) }),
  writeFile: z.object({
    id: workspaceId,
    path: z.string().min(1).max(4_096),
    text: z.string().max(4 * 1024 * 1024),
    version: fingerprint,
  }),
  delete: z.object({
    id: workspaceId,
    // The fingerprint of the changes the user agreed to lose.
    discard: z.string().max(128).nullable(),
  }),
  project: z.object({ id: projectId }),
  clone: z.object({ source: z.string().min(1).max(2048) }),
  create: z.object({ name: z.string().min(1).max(100) }),
  rename: z.object({ id: workspaceId, name: z.string().max(workspaceNameLimit) }),
  move: z.object({ id: workspaceId, towards: z.enum(['start', 'end']) }),
  editor: z.object({ editor }),
  openInEditor: z.object({ id: workspaceId, editor }),
  newWorkspace: z.object({
    projectId,
    name: z.string().max(workspaceNameLimit),
    branch: z.string().min(1).max(4_096).optional(),
    numbered: z.boolean().optional(),
  }),
  save: z.object({
    projectId,
    recipe: z.object({
      setup: command,
      run: command,
      files: z.array(z.string().max(1_024)).max(100),
    }),
    revision: fingerprint.nullable(),
  }),
  approve: z.object({ projectId, fingerprint }),
  output: z.object({ id: workspaceId, since: z.number().int().nonnegative() }),
};

/** How long deleting waits for the workspace's terminals to exit after hanging them up. */
const terminalExitGraceMs = 5_000;

interface WorkspaceBridgeOptions {
  readonly manager: WorkspaceManager;
  readonly terminals: TerminalHost;
  readonly terminalBridge: TerminalBridge;
  /** The login shell's, where agents and editors are looked up. */
  readonly environment: () => Promise<NodeJS.ProcessEnv>;
  /** For a tool installed since. */
  readonly rereadEnvironment: () => Promise<NodeJS.ProcessEnv>;
  readonly preferences: Preferences;
}

export function registerWorkspaceBridge(router: IpcRouter, options: WorkspaceBridgeOptions): void {
  const { manager, terminals, terminalBridge, preferences } = options;

  const mayEndJobsIn = async (
    ids: readonly WorkspaceId[],
    ending: { kind: 'archive' | 'forget'; name: string },
    contents: WebContents,
  ): Promise<boolean> => {
    const jobs = await terminals.runningJobs((session) => ids.includes(session.workspaceId));
    return jobs.length === 0 || confirmEnding(contents, { ...ending, jobs });
  };
  const mayEndJobsOf = async (
    id: WorkspaceId,
    kind: 'archive' | 'forget',
    contents: WebContents,
  ): Promise<boolean> => {
    const name = (await manager.workspaces()).find((info) => info.id === id)?.name ?? '';
    return mayEndJobsIn([id], { kind, name }, contents);
  };

  /** True once every process has exited. */
  const closeSessionsOf = (id: WorkspaceId): Promise<boolean> => {
    const exits = terminals
      .list()
      .filter((session) => session.workspaceId === id)
      .map((session) => terminalBridge.close(session.id));
    return Promise.race([
      Promise.all(exits).then(() => true),
      new Promise<false>((resolve) =>
        setTimeout(() => {
          resolve(false);
        }, terminalExitGraceMs).unref(),
      ),
    ]);
  };

  router.handle(channels.projectList, schemas.none, () => manager.projects());
  router.handle(channels.projectAdd, schemas.none, (_payload, contents) =>
    attempt(async () => {
      const folder = await chooseFolder(contents, {
        title: 'Add a project',
        buttonLabel: 'Add project',
        properties: ['openDirectory'],
      });
      return folder === undefined ? null : manager.addProject(folder);
    }),
  );
  /** Asks for the folder the project goes in, opening where the last one went. */
  const inNewFolder = (
    contents: WebContents,
    buttonLabel: string,
    make: (parent: string) => Promise<ProjectInfo>,
  ) =>
    attempt(async () => {
      const last = preferences.get('clone-parent');
      const parent = await chooseFolder(contents, {
        title: 'Where should the project go?',
        buttonLabel,
        properties: ['openDirectory', 'createDirectory'],
        ...(last && { defaultPath: last }),
      });
      if (parent === undefined) return null;
      preferences.set('clone-parent', parent);
      return make(parent);
    });
  router.handle(channels.projectClone, schemas.clone, ({ source }, contents) =>
    inNewFolder(contents, 'Clone here', (parent) => manager.cloneProject(source, parent)),
  );
  router.handle(channels.projectCreate, schemas.create, ({ name }, contents) =>
    inNewFolder(contents, 'Create here', (parent) => manager.createProject(name, parent)),
  );
  router.handle(channels.projectForget, schemas.project, ({ id }, contents) =>
    attempt(async () => {
      const name = (await manager.projects()).find((info) => info.id === id)?.name ?? '';
      const own = (await manager.workspaces()).filter((info) => info.projectId === id);
      const ids = own.map((info) => info.id);
      if (!(await mayEndJobsIn(ids, { kind: 'forget', name }, contents))) return null;
      return manager.forgetProject(id, (workspaces) => {
        for (const workspace of workspaces) void closeSessionsOf(workspace);
      });
    }),
  );
  router.handle(channels.recipeSave, schemas.save, ({ projectId, recipe, revision }) =>
    attempt(() => manager.saveRecipe(projectId, recipe, revision).then(() => undefined)),
  );
  router.handle(channels.recipeApprove, schemas.approve, ({ projectId, fingerprint }) =>
    attempt(() => manager.approveRecipe(projectId, fingerprint).then(() => undefined)),
  );

  router.handle(channels.workspaceList, schemas.none, () => manager.workspaces());
  router.handle(
    channels.workspaceCreate,
    schemas.newWorkspace,
    ({ projectId, name, branch, numbered }) =>
      attempt(() => manager.createWorkspace(projectId, name, branch, undefined, numbered)),
  );
  router.handle(channels.workspaceBranches, schemas.project, ({ id }) =>
    attempt(() => manager.branches(id)),
  );
  router.handle(channels.workspaceStart, schemas.workspace, ({ id }) =>
    attempt(async () => outcome(await manager.start(id))),
  );
  router.handle(channels.workspaceSetup, schemas.workspace, ({ id }) =>
    attempt(async () => outcome(await manager.setup(id))),
  );
  router.handle(channels.workspaceStop, schemas.workspace, ({ id }) =>
    attempt(() => manager.stop(id).then(() => undefined)),
  );
  router.handle(channels.workspaceArchive, schemas.workspace, ({ id }, contents) =>
    attempt(async () => {
      if (!(await mayEndJobsOf(id, 'archive', contents))) return false;
      // A server in one of its terminals may hold the workspace's ports, so they end first.
      for (const session of terminals.list()) {
        if (session.workspaceId === id && terminals.get(session.id)) {
          void terminalBridge.close(session.id);
        }
      }
      // What earlier runs left goes only now: a refused archive keeps it.
      await manager.archive(id, () => {
        void closeSessionsOf(id);
      });
      return true;
    }),
  );
  router.handle(channels.workspaceRestore, schemas.workspace, ({ id }) =>
    attempt(() => {
      manager.restore(id);
      return undefined;
    }),
  );
  router.handle(channels.workspaceForget, schemas.workspace, ({ id }, contents) =>
    attempt(async () => {
      if (!(await mayEndJobsOf(id, 'forget', contents))) return;
      // Sessions end before the record goes, so none can write for a workspace that is gone.
      await manager.forget(id, () => {
        void closeSessionsOf(id);
      });
    }),
  );
  router.handle(channels.workspaceRemoval, schemas.workspace, ({ id }) =>
    attempt(async () => {
      const jobs = await terminals.runningJobs((session) => session.workspaceId === id);
      return { ...(await manager.removal(id)), jobs };
    }),
  );
  // The window asked first, naming the changes and the jobs that deleting ends.
  router.handle(channels.workspaceDelete, schemas.delete, ({ id, discard }) =>
    attempt(() =>
      // Writers stop before the manager checks the changes again and removes the folder.
      manager.remove(id, discard, async () => {
        if (!(await closeSessionsOf(id))) {
          throw new Error(
            'A program in the workspace’s terminals did not end, so nothing was deleted. End it, then delete the workspace again.',
          );
        }
      }),
    ),
  );
  router.handle(channels.workspaceShipState, schemas.workspace, ({ id }) =>
    attempt(() => manager.shipState(id)),
  );
  router.handle(channels.workspaceShip, schemas.ship, ({ id, message }) =>
    attempt(() => manager.ship(id, message)),
  );
  router.handle(channels.workspacePullRequestFailures, schemas.workspace, ({ id }) =>
    attempt(() => manager.pullRequestFailures(id)),
  );
  router.handle(channels.workspacePullRequestReview, schemas.workspace, ({ id }) =>
    attempt(() => manager.pullRequestReview(id)),
  );
  router.handle(channels.workspaceDiscardFile, schemas.file, ({ id, path }) =>
    attempt(() => manager.discardFile(id, path)),
  );
  router.handle(channels.workspaceFiles, schemas.workspace, ({ id }) =>
    attempt(() => manager.files(id)),
  );
  router.handle(channels.workspaceReadFile, schemas.file, ({ id, path }) =>
    attempt(() => manager.readFile(id, path)),
  );
  router.handle(channels.workspaceWriteFile, schemas.writeFile, ({ id, path, text, version }) =>
    attempt(() => manager.writeFile(id, path, text, version)),
  );
  router.handle(channels.workspaceChanges, schemas.workspace, ({ id }) =>
    attempt(() => manager.changes(id)),
  );
  router.handle(channels.workspaceCommits, schemas.workspace, ({ id }) =>
    attempt(() => manager.commits(id)),
  );
  router.handle(channels.workspaceChangeSummaries, schemas.none, () => manager.changeSummaries());
  router.handle(channels.workspacePullRequests, schemas.none, () => manager.pullRequests());
  router.handle(channels.workspaceRename, schemas.rename, ({ id, name }) =>
    attempt(() => {
      manager.rename(id, name);
      return undefined;
    }),
  );
  router.handle(channels.workspaceMove, schemas.move, ({ id, towards }) =>
    attempt(() => {
      manager.move(id, towards);
      return undefined;
    }),
  );
  router.handle(channels.workspaceReveal, schemas.workspace, ({ id }) =>
    attempt(async () => {
      const failure = await shell.openPath(manager.checkoutPath(id));
      if (failure) throw new WorkspaceError(failure);
      return undefined;
    }),
  );
  router.handle(channels.workspaceOpenPage, schemas.workspace, ({ id }) =>
    attempt(async () => {
      // The address the runtime found the service on, never one from the window.
      const state = manager.environmentState(id);
      const page = state.phase === 'running' ? state.page : null;
      if (!page) throw new WorkspaceError('That workspace is not serving a page.');
      await openInBrowser(page.url);
    }),
  );
  router.handle(channels.workspaceOpenInEditor, schemas.openInEditor, ({ id, editor }) =>
    attempt(async () => {
      const folder = manager.checkoutPath(id);
      const env = await options.environment();
      const launcher = (await availableEditors(env)).find((found) => found.id === editor);
      if (!launcher) throw new WorkspaceError(notFound(editor));
      try {
        await openFolder(launcher, folder, env);
      } catch (error) {
        throw new WorkspaceError(
          `${launcher.name} did not start: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      preferences.set('editor', editor);
    }),
  );
  router.handle(channels.editorList, schemas.none, async (): Promise<EditorChoice> => {
    const found = (await availableEditors(await options.environment())).map(({ id, name }) => ({
      id,
      name,
    }));
    return { found, chosen: chosenEditor(preferences.get('editor'), found) };
  });
  router.handle(channels.editorChoose, schemas.editor, ({ editor }) =>
    attempt(async () => {
      const found = await availableEditors(await options.environment());
      if (!found.some((other) => other.id === editor)) throw new WorkspaceError(notFound(editor));
      preferences.set('editor', editor);
    }),
  );
  router.handle(channels.workspaceOutput, schemas.output, ({ id, since }) =>
    manager.output(id, since),
  );
  router.handle(channels.agentList, schemas.none, async () =>
    availableAgents(await options.environment()),
  );
  let diagnosis: Promise<ProviderReport> | undefined;
  router.handle(channels.agentDiagnose, schemas.diagnose, ({ again }) => {
    if (again) diagnosis = undefined;
    diagnosis ??= (again ? options.rereadEnvironment() : options.environment()).then(
      async (env) => ({
        providers: await diagnoseProviders(env),
        delegation: process.platform !== 'win32',
      }),
    );
    return diagnosis;
  });

  manager.onChange(
    coalesce(50, () => {
      broadcast(channels.workspaceChanged);
    }),
  );
  const grown = new Set<WorkspaceId>();
  const announceOutput = coalesce(100, () => {
    for (const id of grown) broadcast(channels.workspaceOutputChanged, id);
    grown.clear();
  });
  manager.onOutput((id) => {
    grown.add(id);
    announceOutput();
  });
}

function notFound(editor: keyof typeof editorNames): string {
  return `${editorNames[editor]} is not on the login shell's PATH.`;
}

/** Reasons the workspace's state cannot show; everything else it shows itself. */
function outcome(result: StartResult | SetupResult | Refusal): StartOutcome {
  switch (result.kind) {
    case 'no-recipe':
    case 'needs-approval':
    case 'no-run-command':
      return result.kind;
    default:
      return 'started';
  }
}

async function chooseFolder(
  contents: WebContents,
  options: Electron.OpenDialogOptions,
): Promise<string | undefined> {
  const window = BrowserWindow.fromWebContents(contents);
  const { canceled, filePaths } = await (window
    ? dialog.showOpenDialog(window, options)
    : dialog.showOpenDialog(options));
  return canceled ? undefined : filePaths[0];
}
