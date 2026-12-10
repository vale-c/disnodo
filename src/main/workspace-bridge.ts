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
import { editorIds, editorNames } from '@shared/editor';
import { ipc, type StartOutcome } from '@shared/ipc';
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

const filePath = z.string().min(1).max(4_096);
const branchName = z.string().min(1).max(4_096);

const schemas = {
  none: z.tuple([]),
  diagnose: z.tuple([z.boolean().optional()]),
  workspace: z.tuple([workspaceId]),
  ship: z.tuple([workspaceId, z.string().max(20_000).nullable()]),
  // The manager refuses a path that leaves the checkout.
  file: z.tuple([workspaceId, filePath]),
  writeFile: z.tuple([workspaceId, filePath, z.string().max(4 * 1024 * 1024), fingerprint]),
  // The fingerprint of the changes the user agreed to lose.
  delete: z.tuple([workspaceId, z.string().max(128).nullable()]),
  project: z.tuple([projectId]),
  clone: z.tuple([z.string().min(1).max(2048)]),
  create: z.tuple([z.string().min(1).max(100)]),
  rename: z.tuple([workspaceId, z.string().max(workspaceNameLimit)]),
  move: z.tuple([workspaceId, z.enum(['start', 'end'])]),
  editor: z.tuple([editor]),
  openInEditor: z.tuple([workspaceId, editor]),
  newWorkspace: z.tuple([
    projectId,
    z.strictObject({
      name: z.string().max(workspaceNameLimit),
      named: z.boolean().optional(),
      branch: z
        .discriminatedUnion('kind', [
          z.strictObject({
            kind: z.literal('new'),
            name: branchName.optional(),
            from: branchName.optional(),
          }),
          z.strictObject({ kind: z.literal('existing'), name: branchName }),
        ])
        .optional(),
    }),
  ]),
  save: z.tuple([
    projectId,
    z.object({
      setup: command,
      run: command,
      files: z.array(z.string().max(1_024)).max(100),
    }),
    fingerprint.nullable(),
  ]),
  approve: z.tuple([projectId, fingerprint]),
  output: z.tuple([workspaceId, z.number().int().nonnegative()]),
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

  router.handle(ipc.workspaces.projects, schemas.none, () => manager.projects());
  router.handle(ipc.workspaces.addProject, schemas.none, (_payload, contents) =>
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
  router.handle(ipc.workspaces.cloneProject, schemas.clone, ([source], contents) =>
    inNewFolder(contents, 'Clone here', (parent) => manager.cloneProject(source, parent)),
  );
  router.handle(ipc.workspaces.createProject, schemas.create, ([name], contents) =>
    inNewFolder(contents, 'Create here', (parent) => manager.createProject(name, parent)),
  );
  router.handle(ipc.workspaces.forgetProject, schemas.project, ([id], contents) =>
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
  router.handle(ipc.workspaces.saveRecipe, schemas.save, ([projectId, recipe, revision]) =>
    attempt(() => manager.saveRecipe(projectId, recipe, revision)),
  );
  router.handle(ipc.workspaces.approveRecipe, schemas.approve, ([projectId, fingerprint]) =>
    attempt(() => manager.approveRecipe(projectId, fingerprint)),
  );

  router.handle(ipc.workspaces.list, schemas.none, () => manager.workspaces());
  router.handle(ipc.workspaces.create, schemas.newWorkspace, ([projectId, request]) =>
    attempt(() => manager.createWorkspace(projectId, request)),
  );
  router.handle(ipc.workspaces.branches, schemas.project, ([id]) =>
    attempt(() => manager.branches(id)),
  );
  router.handle(ipc.workspaces.start, schemas.workspace, ([id]) =>
    attempt(async () => outcome(await manager.start(id))),
  );
  router.handle(ipc.workspaces.setup, schemas.workspace, ([id]) =>
    attempt(async () => outcome(await manager.setup(id))),
  );
  router.handle(ipc.workspaces.stop, schemas.workspace, ([id]) =>
    attempt(() => manager.stop(id).then(() => undefined)),
  );
  router.handle(ipc.workspaces.archive, schemas.workspace, ([id], contents) =>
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
  router.handle(ipc.workspaces.restore, schemas.workspace, ([id]) =>
    attempt(() => {
      manager.restore(id);
    }),
  );
  router.handle(ipc.workspaces.forget, schemas.workspace, ([id], contents) =>
    attempt(async () => {
      if (!(await mayEndJobsOf(id, 'forget', contents))) return;
      // Sessions end before the record goes, so none can write for a workspace that is gone.
      await manager.forget(id, () => {
        void closeSessionsOf(id);
      });
    }),
  );
  router.handle(ipc.workspaces.removal, schemas.workspace, ([id]) =>
    attempt(async () => {
      const jobs = await terminals.runningJobs((session) => session.workspaceId === id);
      return { ...(await manager.removal(id)), jobs };
    }),
  );
  // The window asked first, naming the changes and the jobs that deleting ends.
  router.handle(ipc.workspaces.delete, schemas.delete, ([id, discard]) =>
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
  router.handle(ipc.workspaces.shipState, schemas.workspace, ([id]) =>
    attempt(() => manager.shipState(id)),
  );
  router.handle(ipc.workspaces.ship, schemas.ship, ([id, message]) =>
    attempt(() => manager.ship(id, message)),
  );
  router.handle(ipc.workspaces.pullRequestFailures, schemas.workspace, ([id]) =>
    attempt(() => manager.pullRequestFailures(id)),
  );
  router.handle(ipc.workspaces.pullRequestReview, schemas.workspace, ([id]) =>
    attempt(() => manager.pullRequestReview(id)),
  );
  router.handle(ipc.workspaces.discardFile, schemas.file, ([id, path]) =>
    attempt(() => manager.discardFile(id, path)),
  );
  router.handle(ipc.workspaces.files, schemas.workspace, ([id]) =>
    attempt(() => manager.files(id)),
  );
  router.handle(ipc.workspaces.readFile, schemas.file, ([id, path]) =>
    attempt(() => manager.readFile(id, path)),
  );
  router.handle(ipc.workspaces.writeFile, schemas.writeFile, ([id, path, text, version]) =>
    attempt(() => manager.writeFile(id, path, text, version)),
  );
  router.handle(ipc.workspaces.changes, schemas.workspace, ([id]) =>
    attempt(() => manager.changes(id)),
  );
  router.handle(ipc.workspaces.commits, schemas.workspace, ([id]) =>
    attempt(() => manager.commits(id)),
  );
  router.handle(ipc.workspaces.changeSummaries, schemas.none, () => manager.changeSummaries());
  router.handle(ipc.workspaces.pullRequests, schemas.none, () => manager.pullRequests());
  router.handle(ipc.workspaces.rename, schemas.rename, ([id, name]) =>
    attempt(() => {
      manager.rename(id, name);
    }),
  );
  router.handle(ipc.workspaces.retitle, schemas.rename, ([id, title]) =>
    attempt(() => {
      manager.retitle(id, title);
    }),
  );
  router.handle(ipc.workspaces.move, schemas.move, ([id, towards]) =>
    attempt(() => {
      manager.move(id, towards);
    }),
  );
  router.handle(ipc.workspaces.reveal, schemas.workspace, ([id]) =>
    attempt(async () => {
      const failure = await shell.openPath(manager.checkoutPath(id));
      if (failure) throw new WorkspaceError(failure);
    }),
  );
  router.handle(ipc.workspaces.openPage, schemas.workspace, ([id]) =>
    attempt(async () => {
      // The address the runtime found the service on, never one from the window.
      const state = manager.environmentState(id);
      const page = state.phase === 'running' ? state.page : null;
      if (!page) throw new WorkspaceError('That workspace is not serving a page.');
      await openInBrowser(page.url);
    }),
  );
  router.handle(ipc.workspaces.openInEditor, schemas.openInEditor, ([id, editor]) =>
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
  router.handle(ipc.workspaces.editors, schemas.none, async () => {
    const found = (await availableEditors(await options.environment())).map(({ id, name }) => ({
      id,
      name,
    }));
    return { found, chosen: chosenEditor(preferences.get('editor'), found) };
  });
  router.handle(ipc.workspaces.chooseEditor, schemas.editor, ([editor]) =>
    attempt(async () => {
      const found = await availableEditors(await options.environment());
      if (!found.some((other) => other.id === editor)) throw new WorkspaceError(notFound(editor));
      preferences.set('editor', editor);
    }),
  );
  router.handle(ipc.workspaces.output, schemas.output, ([id, since]) => manager.output(id, since));
  router.handle(ipc.workspaces.agents, schemas.none, async () =>
    availableAgents(await options.environment()),
  );
  let diagnosis: Promise<ProviderReport> | undefined;
  router.handle(ipc.workspaces.diagnoseAgents, schemas.diagnose, ([again = false]) => {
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
      broadcast(ipc.workspaces.onChanged);
    }),
  );
  const grown = new Set<WorkspaceId>();
  const announceOutput = coalesce(100, () => {
    for (const id of grown) broadcast(ipc.workspaces.onOutput, id);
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
