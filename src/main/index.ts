import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { BrowserWindow, app, dialog, nativeTheme } from 'electron';
import { z } from 'zod';
import { agentCommand, agentLaunch, installLaunch } from '../core/agents/agents';
import { findCodexSession } from '../core/agents/codex-sessions';
import { handoffNote } from '../core/agents/handoff';
import { agentName, agentProvider } from '@shared/agents';
import { registerThemePicker } from './theme-picker';
import { agentWords, applyTheme, registerSettingsBridge } from './settings-bridge';
import { loginShellEnvironment } from '../core/process/shell-environment';
import { openDatabase } from '../core/storage/database';
import { Preferences } from '../core/storage/preferences';
import { KeptSessions } from '../core/terminal/kept-sessions';
import { defaultShell, TerminalHost } from '../core/terminal/terminal-host';
import { WorkspaceManager } from '../core/workspace/manager';
import { WorkspaceError } from '../core/workspace/errors';
import { ipc } from '@shared/ipc';
import { originOf } from '@shared/origin';
import type { TerminalSessionId } from '@shared/terminal';
import { registerAppBridge } from './app-bridge';
import { appOrigin, registerAppProtocol, registerAppScheme } from './app-protocol';
import { registerAttachmentBridge } from './attachment-bridge';
import { IpcRouter, send } from './ipc';
import { installApplicationMenu } from './menu';
import { PreviewController, type PreviewTarget } from './preview';
import { registerPreviewBridge } from './preview-bridge';
import { installQuitFlow } from './quit';
import { applyAppSessionPolicy, applyGlobalWebContentsPolicy } from './security';
import { registerTerminalBridge, type TerminalLauncher } from './terminal-bridge';
import { registerUpdateBridge } from './update-bridge';
import { registerUsageBridge } from './usage-bridge';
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
    // macOS takes the icon from the packaged app; Linux takes it from the window.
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
      send(contents, ipc.preview.onChanged);
    },
    // A shortcut pressed in the page runs in the app, which takes the focus back.
    onCommand: (command) => {
      if (contents.isDestroyed()) return;
      contents.focus();
      send(contents, ipc.onCommand, command);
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

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.enableSandbox();
  applyGlobalWebContentsPolicy();

  // Tools installed through shell profiles resolve as in the user's terminal.
  const readEnvironment = () =>
    loginShellEnvironment({
      shell: defaultShell(process.env, process.platform).file,
      base: process.env,
      nodePath: process.execPath,
    });
  let environment = readEnvironment();
  let terminals: TerminalHost | undefined;
  let manager: WorkspaceManager | undefined;
  let stopUsage: (() => Promise<void>) | undefined;
  let unsavedFiles: readonly string[] = [];
  const { guardWindow, canOpenWindow, restartForUpdate } = installQuitFlow({
    runningJobs: async () => (await terminals?.runningJobs()) ?? [],
    jobsEndingOnRestart: () =>
      terminals?.list().flatMap(({ id }) => terminals?.get(id)?.jobEndingOnShutdown() ?? []) ?? [],
    unsavedFiles: () => unsavedFiles,
    forgetUnsaved: () => {
      unsavedFiles = [];
    },
    shutdown: () => Promise.allSettled([terminals?.shutdown(), manager?.shutdown(), stopUsage?.()]),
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
    const host = new TerminalHost({
      baseEnv: process.env,
      platform: process.platform,
      keptSessions: new KeptSessions(db),
    });
    terminals = host;
    const workspaces = new WorkspaceManager({
      db,
      workspacesRoot,
      standaloneRoot: join(app.getPath('userData'), 'tasks'),
      environment,
    });
    manager = workspaces;
    registerAppProtocol();
    applyAppSessionPolicy(rendererOrigin);
    installApplicationMenu();
    applyTheme(preferences);
    const router = new IpcRouter(rendererOrigin);
    const attachmentBridge = await registerAttachmentBridge(router, db, host, workspaces);
    registerAppBridge(router, () => mainWindow);
    registerSettingsBridge(router, preferences);
    registerThemePicker(router, workspaces);
    stopUsage = registerUsageBridge(router, () => environment);
    router.on(
      ipc.workspaces.reportUnsaved,
      z.tuple([z.array(z.string().max(4_096)).max(1_000)]),
      ([paths]) => {
        unsavedFiles = paths;
      },
    );
    const launch: TerminalLauncher = async ({
      workspaceId,
      size,
      agent,
      prompt,
      handoffFrom,
      withAttachments,
      resume,
      install,
    }) => {
      const baseEnv = await environment;
      const command = agent === undefined ? undefined : await agentCommand(baseEnv, agent);
      if (
        agent !== undefined &&
        (handoffFrom !== undefined || withAttachments) &&
        command === null
      ) {
        throw new WorkspaceError(`${agentName(agent)} is no longer available.`);
      }
      const cwd = workspaces.taskPath(workspaceId);
      const shell = defaultShell(baseEnv, process.platform);
      // An agent that takes its session id from us starts under one, to be resumed by it.
      const assigns = agent !== undefined && agentProvider(agent).resume?.assign !== undefined;
      const sessionId =
        agent === undefined ? undefined : (resume?.id ?? (assigns ? randomUUID() : undefined));
      // A reopened session keeps its id.
      const id = resume?.session ?? (randomUUID() as TerminalSessionId);
      if (install !== undefined) {
        return { id, workspaceId, cwd, size, baseEnv, command: installLaunch(install, shell) };
      }
      return {
        id,
        workspaceId,
        cwd,
        size,
        baseEnv,
        ...(agent === undefined
          ? {}
          : {
              command: agentLaunch(agent, shell, {
                command: command ?? undefined,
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
    const terminalBridge = registerTerminalBridge(
      router,
      host,
      launch,
      attachmentBridge,
      async (source) => {
        workspaces.taskPath(source.workspaceId);
        return handoffNote(source, await environment);
      },
    );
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
    registerUpdateBridge(router, restartForUpdate, openWindow);
    void workspaces.refresh().catch((error: unknown) => {
      console.error('[workspace] checking saved workspaces failed', error);
    });
    // Worktrees change outside Disnodo; look again whenever the user comes back.
    app.on('browser-window-focus', () => {
      void workspaces.refresh().catch(() => undefined);
    });
    openWindow();

    app.on('activate', () => {
      if (!mainWindow && canOpenWindow()) openWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
