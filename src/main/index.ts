import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { BrowserWindow, app, dialog, nativeTheme } from 'electron';
import { z } from 'zod';
import { agentCommand, agentLaunch, installLaunch } from '../core/agents/agents';
import { findCodexSession } from '../core/agents/codex-sessions';
import { agentProvider, isAgentId } from '@shared/agents';
import { agentWords, applyTheme, registerSettingsBridge } from './settings-bridge';
import { loginShellEnvironment } from '../core/process/shell-environment';
import { openDatabase } from '../core/storage/database';
import { Preferences } from '../core/storage/preferences';
import { KeptSessions } from '../core/terminal/kept-sessions';
import { KeptDelegations } from './delegation-store';
import { defaultShell, TerminalHost } from '../core/terminal/terminal-host';
import { WorkspaceManager } from '../core/workspace/manager';
import { channels } from '@shared/ipc';
import { originOf } from '@shared/origin';
import type { WorkspaceId } from '@shared/workspace';
import type { TerminalSessionId } from '@shared/terminal';
import { forwardCommand, registerAppBridge } from './app-bridge';
import { appOrigin, registerAppProtocol, registerAppScheme } from './app-protocol';
import { IpcRouter } from './ipc';
import { installApplicationMenu } from './menu';
import { PreviewController, type PreviewTarget } from './preview';
import { notifyPreviewChanged, registerPreviewBridge } from './preview-bridge';
import { installQuitFlow } from './quit';
import { applyAppSessionPolicy, applyGlobalWebContentsPolicy } from './security';
import { registerTerminalBridge, type TerminalLauncher } from './terminal-bridge';
import { Delegation } from './delegation';
import { rememberPlace, savedPlace } from './window-place';
import { registerWorkspaceBridge } from './workspace-bridge';
import icon from '../../build/icon.png?asset';

// The dev server URL is only honoured for unpackaged builds so an inherited
// environment variable can never point a shipped app at foreign content.
const devServerUrl = app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL'];
const rendererUrl = devServerUrl ?? `${appOrigin}/index.html`;
const rendererOrigin = originOf(rendererUrl) ?? appOrigin;

registerAppScheme();

// `pnpm dev` keeps its own state and worktrees. It then runs beside the built
// app the developer uses every day, which would otherwise hold the
// single-instance lock, and never migrates that app's state.
const dev = devServerUrl !== undefined;

// Lets tests and multiple development checkouts run with isolated state.
const userDataOverride =
  process.env['DISNODO_USER_DATA_DIR'] ??
  (dev ? join(app.getPath('appData'), 'Disnodo Dev') : undefined);
if (userDataOverride) app.setPath('userData', userDataOverride);

// Tests and several development checkouts keep their worktrees apart.
const workspacesRoot =
  process.env['DISNODO_WORKSPACES_DIR'] ??
  join(homedir(), '.disnodo', dev ? 'dev-workspaces' : 'workspaces');
/** A renderer that crashes again within this long after a reload is not reloaded. */
const recrashWindowMs = 10_000;

let mainWindow: BrowserWindow | undefined;
let preview: PreviewController | undefined;
/** The workspace whose page the renderer shows, and the page that is. */
let shownWorkspace: WorkspaceId | null = null;
let previewTarget: PreviewTarget | null = null;

function openMainWindow(
  guardWindow: (window: BrowserWindow) => void,
  preferences: Preferences,
): void {
  const place = savedPlace(preferences);
  const window = new BrowserWindow({
    width: 1360,
    height: 860,
    // Where it was. On a first run the system places it.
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
    // Maximizing shows the window, so it waits until there is a page to show.
    if (place?.maximized) window.maximize();
    window.show();
  });
  rememberPlace(window, preferences);
  guardWindow(window);
  // Terminals live in this process, so a reloaded page reattaches with nothing lost.
  // A page that crashes again straight after reloading is left alone.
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
      notifyPreviewChanged(contents);
    },
    onCommand: (command) => {
      forwardCommand(window, command);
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

/**
 * The address the developer last entered, by workspace. It holds over the service's page, so a
 * server started by hand previews too, and a route entered by hand stays when the service moves.
 */
const enteredAddresses = new Map<WorkspaceId, string>();

/** The preview follows the shown workspace's page, clearing the moment it goes away. */
function syncPreview(manager: WorkspaceManager): void {
  const state = shownWorkspace === null ? undefined : manager.environmentState(shownWorkspace);
  const page = state?.phase === 'running' ? state.page : null;
  const url =
    (shownWorkspace === null ? undefined : enteredAddresses.get(shownWorkspace)) ?? page?.url;
  previewTarget =
    shownWorkspace !== null && url
      ? { url, partition: `persist:workspace-${shownWorkspace}` }
      : null;
  preview?.setTarget(previewTarget);
}

/** Loads an address the developer entered for the shown workspace. */
function openAddress(url: string): void {
  if (shownWorkspace === null) return;
  enteredAddresses.set(shownWorkspace, url);
  previewTarget = { url, partition: `persist:workspace-${shownWorkspace}` };
  preview?.open(previewTarget);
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

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.enableSandbox();
  applyGlobalWebContentsPolicy();

  // Tools installed through shell profiles resolve as in the user's terminal. Read at startup,
  // and again when the developer checks for an agent they have just installed.
  const readEnvironment = () =>
    process.platform === 'win32'
      ? Promise.resolve(process.env)
      : loginShellEnvironment({
          shell: defaultShell(process.env, process.platform).file,
          base: process.env,
          nodePath: process.execPath,
        });
  let environment = readEnvironment();
  // Both need the database, so they exist once it has opened.
  let terminals: TerminalHost | undefined;
  let manager: WorkspaceManager | undefined;
  // Files the window holds edits to that are not saved; it reports each change.
  let unsavedFiles: readonly string[] = [];
  const guardWindow = installQuitFlow({
    runningJobs: () => terminals?.runningJobs() ?? Promise.resolve([]),
    unsavedFiles: () => unsavedFiles,
    forgetUnsaved: () => {
      unsavedFiles = [];
    },
    shutdown: () => Promise.allSettled([terminals?.shutdown(), manager?.shutdown()]),
    window: () => mainWindow,
  });

  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  void app.whenReady().then(() => {
    const db = openState();
    if (!db) {
      app.exit(1);
      return;
    }
    const host = new TerminalHost({
      baseEnv: process.env,
      platform: process.platform,
      keptSessions: new KeptSessions(db),
    });
    terminals = host;
    const workspaces = new WorkspaceManager({ db, workspacesRoot, environment });
    manager = workspaces;
    registerAppProtocol();
    applyAppSessionPolicy(rendererOrigin);
    installApplicationMenu();
    const preferences = new Preferences(db);
    applyTheme(preferences);
    const router = new IpcRouter(rendererOrigin);
    registerAppBridge(router, () => mainWindow);
    registerSettingsBridge(router, preferences);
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
      // An agent that takes an id from us starts under one, so it can be resumed by it.
      const sessionId =
        agent === undefined
          ? undefined
          : resume
            ? resume.id
            : agentProvider(agent).resume?.assign
              ? randomUUID()
              : undefined;
      const id = randomUUID() as TerminalSessionId;
      // A resume inherits the past session's delegated work only where Disnodo gave the agent its
      // id at launch. A Codex id is found in Codex's files afterwards, which another Codex in the
      // same folder could have won, so it resumes but inherits nothing.
      const succeeds =
        agent !== undefined && agentProvider(agent).resume?.assign !== undefined
          ? resume?.session
          : undefined;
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
              // Codex picks its own id, and writes it where it keeps its sessions.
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
    // Not on Windows, whose sockets are named pipes; nor when the socket cannot open.
    const delegation =
      process.platform === 'win32'
        ? undefined
        : new Delegation({
            dir: app.getPath('userData'),
            cliPath: join(import.meta.dirname, 'cli.js'),
            host,
            manager: workspaces,
            store: new KeptDelegations(db),
            launch: (request) => launch(request),
            defaultAgent: () => {
              const chosen = preferences.get('agent');
              return chosen !== undefined && isAgentId(chosen) ? chosen : 'claude';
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
        // A shell that fails or times out yields the bare desktop environment; the PATH read
        // before is a better guess than that, so it stays.
        const previous = environment;
        environment = readEnvironment().then((env) => (env === process.env ? previous : env));
        return environment;
      },
      preferences,
    });
    registerPreviewBridge(
      router,
      () => preview,
      (workspaceId) => {
        shownWorkspace = workspaceId;
        syncPreview(workspaces);
      },
      (url) => {
        openAddress(url);
      },
      () => {
        if (shownWorkspace === null) throw new Error('No workspace is shown.');
        return workspaces.checkoutPath(shownWorkspace);
      },
    );
    workspaces.onChange(() => {
      syncPreview(workspaces);
    });
    void workspaces.reconcile().catch((error: unknown) => {
      console.error('[workspace] reconciling saved workspaces failed', error);
    });
    // Worktrees change outside Disnodo; look again whenever the user comes back.
    app.on('browser-window-focus', () => {
      void workspaces.refresh().catch(() => undefined);
    });
    openMainWindow(guardWindow, preferences);

    app.on('activate', () => {
      if (!mainWindow) openMainWindow(guardWindow, preferences);
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
