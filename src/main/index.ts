import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { BrowserWindow, app, dialog, nativeTheme } from 'electron';
import { z } from 'zod';
import { agentCommand, agentLaunch, installLaunch } from '../core/agents/agents';
import { findCodexSession } from '../core/agents/codex-sessions';
import { agentProvider, isAgentId } from '@shared/agents';
import {
  agentWords,
  applyTheme,
  persistentSessionsOn,
  registerSettingsBridge,
  type Persistence,
} from './settings-bridge';
import { loginShellEnvironment } from '../core/process/shell-environment';
import { openDatabase } from '../core/storage/database';
import { Preferences } from '../core/storage/preferences';
import { KeptSessions } from '../core/terminal/kept-sessions';
import { KeptDelegations } from './delegation-store';
import { startLocalService } from '../core/process/owned-process';
import { defaultShell, spawnLocal, TerminalHost } from '../core/terminal/terminal-host';
import { WorkspaceManager } from '../core/workspace/manager';
import { channels } from '@shared/ipc';
import { originOf } from '@shared/origin';
import type { TerminalSessionId } from '@shared/terminal';
import { registerAppBridge } from './app-bridge';
import { appOrigin, registerAppProtocol, registerAppScheme } from './app-protocol';
import { messageBox } from './confirmation';
import { IpcRouter, send } from './ipc';
import { installApplicationMenu } from './menu';
import { PreviewController, type PreviewTarget } from './preview';
import { registerPreviewBridge } from './preview-bridge';
import { installQuitFlow } from './quit';
import { persistenceUnavailable, SessionRuntime, type UnreachableRuntime } from './session-runtime';
import { applyAppSessionPolicy, applyGlobalWebContentsPolicy } from './security';
import { registerTerminalBridge, type TerminalLauncher } from './terminal-bridge';
import { Delegation } from './delegation';
import { rememberPlace, savedPlace } from './window-place';
import { registerWorkspaceBridge } from './workspace-bridge';
import icon from '../../build/icon.png?asset';

// Only unpackaged builds honour it, so an inherited variable never points a shipped app elsewhere.
const devServerUrl = app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL'];
const rendererUrl = devServerUrl ?? `${appOrigin}/index.html`;
const rendererOrigin = originOf(rendererUrl) ?? appOrigin;

registerAppScheme();

// `pnpm dev` keeps its own state and worktrees, so it runs beside the installed app, which holds
// the single-instance lock, and never migrates that app's state.
const dev = devServerUrl !== undefined;
const userDataOverride =
  process.env['DISNODO_USER_DATA_DIR'] ??
  (dev ? join(app.getPath('appData'), 'Disnodo Dev') : undefined);
if (userDataOverride) app.setPath('userData', userDataOverride);

const workspacesRoot =
  process.env['DISNODO_WORKSPACES_DIR'] ??
  join(homedir(), '.disnodo', dev ? 'dev-workspaces' : 'workspaces');
/** A renderer that crashes again within this long after a reload is not reloaded. */
const recrashWindowMs = 10_000;

let mainWindow: BrowserWindow | undefined;
let preview: PreviewController | undefined;

function openMainWindow(
  guardWindow: (window: BrowserWindow) => void,
  preferences: Preferences,
  previewTarget: PreviewTarget | null,
): void {
  const place = savedPlace(preferences);
  const window = new BrowserWindow({
    width: 1360,
    height: 860,
    ...place?.bounds,
    minWidth: 760,
    minHeight: 480,
    show: false,
    title: 'Disnodo',
    // macOS and Windows take the icon from the packaged app; Linux takes it from the window.
    ...(process.platform === 'linux' ? { icon } : {}),
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#16171a' : '#f2f3f6',
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
    },
  });

  window.webContents.on('will-navigate', (event, url) => {
    if (originOf(url) !== rendererOrigin) event.preventDefault();
  });
  window.once('ready-to-show', () => {
    // Maximizing shows the window, so it waits for the page.
    if (place?.maximized) window.maximize();
    window.show();
  });
  rememberPlace(window, preferences);
  guardWindow(window);
  // Terminals live in this process, so a reloaded page loses nothing.
  let lastCrash = 0;
  window.webContents.on('render-process-gone', (_event, details) => {
    console.error('[window] renderer gone', details.reason);
    const now = Date.now();
    if (details.reason === 'clean-exit' || now - lastCrash < recrashWindowMs) return;
    lastCrash = now;
    window.webContents.reload();
  });

  // Held directly: the window's own accessors throw once it is destroyed.
  const contents = window.webContents;
  const windowPreview = new PreviewController(window, {
    onChange: () => {
      send(contents, channels.previewChanged);
    },
    // A shortcut pressed in the page runs in the app, which takes the focus back.
    onCommand: (command) => {
      if (contents.isDestroyed()) return;
      contents.focus();
      send(contents, channels.appCommand, command);
    },
  });
  windowPreview.setTarget(previewTarget);
  window.on('closed', () => {
    if (mainWindow === window) mainWindow = undefined;
    if (preview === windowPreview) preview = undefined;
    windowPreview.dispose();
  });

  void window.loadURL(rendererUrl);
  mainWindow = window;
  preview = windowPreview;
}

/** State written by a newer Disnodo, or damaged, is shown and kept, never reset. */
function openState(): ReturnType<typeof openDatabase> | undefined {
  const file = join(app.getPath('userData'), 'state.db');
  try {
    return openDatabase(file);
  } catch (error) {
    dialog.showErrorBox(
      'Disnodo cannot open its saved state',
      `${error instanceof Error ? error.message : String(error)}\n\nThe file at ${file} was left as it was.`,
    );
    return undefined;
  }
}

function tell(options: Electron.MessageBoxOptions): void {
  void messageBox(mainWindow?.webContents, options);
}

/** Nothing is stopped without asking. */
async function offerToStop(runtime: SessionRuntime, found: readonly UnreachableRuntime[]) {
  const why = found.some(({ why }) => why === 'unresponsive')
    ? 'The process that holds them does not answer.'
    : found.some(({ why }) => why === 'older-version')
      ? 'They were started by another version of Disnodo, which this one cannot reconnect to.'
      : 'This copy of Disnodo cannot prove to them that it is the one that started them.';
  const { response } = await messageBox(mainWindow?.webContents, {
    type: 'warning',
    message: 'Sessions from an earlier run are still running',
    detail: `${why}\n\nThey keep running until they end or are stopped, with any dev servers they kept, which Disnodo cannot show or stop until then. Stopping them hangs up their terminals and ends those servers.`,
    buttons: ['Stop Them', 'Leave Running'],
    defaultId: 1,
    cancelId: 1,
  });
  if (response !== 0) return;
  await Promise.all(found.map(({ runtime: identity }) => runtime.stopUnreachable(identity)));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.enableSandbox();
  applyGlobalWebContentsPolicy();

  // Tools installed through shell profiles resolve as in the user's terminal.
  const readEnvironment = () =>
    process.platform === 'win32'
      ? Promise.resolve(process.env)
      : loginShellEnvironment({
          shell: defaultShell(process.env, process.platform).file,
          base: process.env,
          nodePath: process.execPath,
        });
  let environment = readEnvironment();
  // Set once the database has opened.
  let terminals: TerminalHost | undefined;
  let manager: WorkspaceManager | undefined;
  const runtime =
    process.platform === 'win32'
      ? undefined
      : new SessionRuntime({
          userData: app.getPath('userData'),
          build: `${__DISNODO_BUILD__.version}+${__DISNODO_BUILD__.commit}`,
          script: join(import.meta.dirname, 'runtime.js'),
        });
  let keepSessions = () => false;
  let unsavedFiles: readonly string[] = [];
  const { guardWindow, quitAndStopAll } = installQuitFlow({
    runningJobs: (everything) =>
      terminals?.runningJobs(
        everything || !keepSessions() ? undefined : (session) => !session.persistent,
      ) ?? Promise.resolve([]),
    unsavedFiles: () => unsavedFiles,
    forgetUnsaved: () => {
      unsavedFiles = [];
    },
    shutdown: async (everything) => {
      const stopAll = everything || !keepSessions();
      runtime?.prepareToQuit();
      await Promise.allSettled([terminals?.shutdown({ stopAll }), manager?.shutdown({ stopAll })]);
      if (stopAll)
        await runtime?.stopAll().catch((error: unknown) => {
          console.error('[runtime] stopping the session runtime failed', error);
        });
      else runtime?.disconnect();
    },
    window: () => mainWindow,
  });

  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  void app.whenReady().then(async () => {
    const db = openState();
    if (!db) {
      app.exit(1);
      return;
    }
    const preferences = new Preferences(db);
    // Asking touches the system keychain, so only once someone wants sessions to keep running.
    let persistenceKnown: string | undefined | null = null;
    let persistenceAsked: Promise<string | undefined> | undefined;
    const persistence: Persistence = {
      known: () => persistenceKnown,
      check: () =>
        (persistenceAsked ??= persistenceUnavailable().then(
          (reason) => (persistenceKnown = reason),
        )),
    };
    if (preferences.get('persistent-sessions') === 'on') await persistence.check();
    keepSessions = () => runtime !== undefined && persistentSessionsOn(preferences, persistence);
    const host = new TerminalHost({
      baseEnv: process.env,
      platform: process.platform,
      keptSessions: new KeptSessions(db),
      spawner: () => (runtime && keepSessions() ? runtime.spawner : spawnLocal),
    });
    terminals = host;
    // Kept sessions come back before anything reads the session list, whatever the setting.
    runtime?.onConnected((connection) => {
      host.adopt((changed) => connection.adopt(changed));
      // At startup the services wait for the workspaces, which open after the sessions.
      if (manager) void manager.adoptServices(connection.adoptServices());
    });
    const reconnected = runtime ? await runtime.reconnect() : undefined;
    runtime?.onUnavailable((reason) => {
      tell({
        type: 'warning',
        message: 'New sessions will not keep running after quit',
        detail: `Disnodo could not use the process that keeps sessions running, so new sessions run in Disnodo itself for now. ${reason}`,
      });
    });
    runtime?.onLost((reason) => {
      console.error('[runtime] the session runtime was lost:', reason);
      tell({
        type: 'error',
        message: 'Sessions that keep running have ended',
        detail: `The process that held them stopped. ${reason}`,
      });
    });
    const workspaces = new WorkspaceManager({
      db,
      workspacesRoot,
      environment,
      startService: () => (runtime && keepSessions() ? runtime.serviceStarter : startLocalService),
    });
    manager = workspaces;
    if (runtime?.connection) void workspaces.adoptServices(runtime.connection.adoptServices());
    registerAppProtocol();
    applyAppSessionPolicy(rendererOrigin);
    installApplicationMenu();
    applyTheme(preferences);
    const router = new IpcRouter(rendererOrigin);
    registerAppBridge(router, () => mainWindow, quitAndStopAll);
    registerSettingsBridge(router, preferences, persistence);
    router.on(channels.filesUnsaved, z.array(z.string().max(4_096)).max(1_000), (paths) => {
      unsavedFiles = paths;
    });
    const launch: TerminalLauncher = async ({
      workspaceId,
      size,
      agent,
      prompt,
      resume,
      install,
    }) => {
      const cwd = workspaces.checkoutPath(workspaceId);
      const baseEnv = await environment;
      const shell = defaultShell(baseEnv, process.platform);
      // An agent that takes its session id from us starts under one, to be resumed by it.
      const assigns = agent !== undefined && agentProvider(agent).resume?.assign !== undefined;
      const sessionId =
        agent === undefined ? undefined : (resume?.id ?? (assigns ? randomUUID() : undefined));
      const id = randomUUID() as TerminalSessionId;
      // Only an id Disnodo gave is proof of the same session. A Codex id is found in Codex's files
      // afterwards, which another Codex in the same folder could have won: it inherits nothing.
      const succeeds = assigns ? resume?.session : undefined;
      if (install !== undefined) {
        return { id, workspaceId, cwd, size, baseEnv, command: installLaunch(install, shell) };
      }
      return {
        id,
        workspaceId,
        cwd,
        size,
        baseEnv,
        ...(delegation && {
          env: delegation.envFor({ workspaceId, sessionId: id, succeeds }, baseEnv['PATH']),
        }),
        ...(agent === undefined
          ? {}
          : {
              ...agentLaunch(agent, shell, {
                command: (await agentCommand(baseEnv, agent)) ?? undefined,
                extra: agentWords(preferences, agent),
                prompt,
                sessionId,
                resume: resume !== undefined,
              }),
              agent,
              ...(sessionId !== undefined && { resumeId: sessionId }),
              ...(agent === 'codex' &&
                sessionId === undefined && {
                  findResumeId: ({ since, claimed }) =>
                    findCodexSession({
                      home: baseEnv['CODEX_HOME'] ?? join(homedir(), '.codex'),
                      cwd,
                      since,
                      claimed,
                    }),
                }),
            }),
      };
    };
    // Windows sockets are named pipes.
    const delegation =
      process.platform === 'win32'
        ? undefined
        : new Delegation({
            dir: app.getPath('userData'),
            cliPath: join(import.meta.dirname, 'cli.js'),
            host,
            manager: workspaces,
            store: new KeptDelegations(db),
            launch,
            defaultAgent: () => {
              const chosen = preferences.get('agent');
              // A retired agent no longer starts, so its old choice falls back too.
              return chosen !== undefined && isAgentId(chosen) && !agentProvider(chosen).retired
                ? chosen
                : 'claude';
            },
          });
    void delegation?.start().catch((error: unknown) => {
      console.error('[delegation] the control socket did not open', error);
    });
    app.on('will-quit', () => {
      delegation?.dispose();
    });
    const terminalBridge = registerTerminalBridge(router, host, launch);
    registerWorkspaceBridge(router, {
      manager: workspaces,
      terminals: host,
      terminalBridge,
      environment: () => environment,
      rereadEnvironment: () => {
        // A shell that fails yields the bare desktop environment: the earlier read is better.
        const previous = environment;
        environment = readEnvironment().then((env) => (env === process.env ? previous : env));
        return environment;
      },
      preferences,
    });
    const previewTarget = registerPreviewBridge(router, workspaces, () => preview);
    const openWindow = () => {
      openMainWindow(guardWindow, preferences, previewTarget());
    };
    void workspaces.reconcile().catch((error: unknown) => {
      console.error('[workspace] reconciling saved workspaces failed', error);
    });
    // Worktrees change outside Disnodo; look again whenever the user comes back.
    app.on('browser-window-focus', () => {
      void workspaces.refresh().catch(() => undefined);
    });
    openWindow();
    if (runtime && reconnected && reconnected.unreachable.length > 0) {
      void offerToStop(runtime, reconnected.unreachable);
    }
    if (reconnected?.died) {
      tell({
        type: 'warning',
        message: 'Sessions that kept running have ended',
        detail:
          'The process that held them stopped while Disnodo was closed. Agent sessions that can be resumed are listed with the ones from earlier runs.',
      });
    }

    app.on('activate', () => {
      if (!mainWindow) openWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
