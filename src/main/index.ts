import { homedir } from 'node:os';
import { join } from 'node:path';
import { BrowserWindow, app, nativeTheme } from 'electron';
import type { OwnedProcess } from '../core/process/owned-process';
import { TerminalHost } from '../core/terminal/terminal-host';
import { originOf } from '@shared/origin';
import { forwardCommand, registerAppBridge } from './app-bridge';
import { appOrigin, registerAppProtocol, registerAppScheme } from './app-protocol';
import { IpcRouter } from './ipc';
import { installApplicationMenu } from './menu';
import { PreviewController } from './preview';
import { notifyPreviewChanged, registerPreviewBridge } from './preview-bridge';
import { startPreviewFixture } from './preview-fixture';
import { installQuitFlow } from './quit';
import { applyAppSessionPolicy, applyGlobalWebContentsPolicy } from './security';
import { registerTerminalBridge } from './terminal-bridge';

// The dev server URL is only honoured for unpackaged builds so an inherited
// environment variable can never point a shipped app at foreign content.
const devServerUrl = app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL'];
const rendererUrl = devServerUrl ?? `${appOrigin}/index.html`;
const rendererOrigin = originOf(rendererUrl) ?? appOrigin;

registerAppScheme();

// Lets tests and multiple development checkouts run with isolated state.
const userDataOverride = process.env['DISNODO_USER_DATA_DIR'];
if (userDataOverride) app.setPath('userData', userDataOverride);

// Until workspaces exist (M1), terminals open in one directory and the
// preview shows a controlled fixture in development builds.
const workspaceRoot = process.env['DISNODO_WORKSPACE'] ?? homedir();
const previewFixtureRoot = app.isPackaged
  ? undefined
  : (process.env['DISNODO_PREVIEW_FIXTURE'] ?? join(app.getAppPath(), 'fixtures/preview-app'));
const previewPartition = 'persist:preview-default';
/** A renderer that crashes again within this long after a reload is not reloaded. */
const recrashWindowMs = 10_000;

let mainWindow: BrowserWindow | undefined;
let preview: PreviewController | undefined;
let previewTarget: string | null = null;
const ownedProcesses = new Set<OwnedProcess>();

function openMainWindow(guardWindow: (window: BrowserWindow) => void): void {
  const window = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 760,
    minHeight: 480,
    show: false,
    title: 'Disnodo',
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
    window.show();
  });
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
  const windowPreview = new PreviewController(window, previewPartition, {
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

async function startFixture(root: string): Promise<void> {
  try {
    const fixture = await startPreviewFixture(root);
    ownedProcesses.add(fixture.process);
    previewTarget = fixture.url;
    preview?.setTarget(previewTarget);
  } catch (error) {
    console.error('[preview] fixture failed to start', error);
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.enableSandbox();
  applyGlobalWebContentsPolicy();

  const terminals = new TerminalHost({ baseEnv: process.env, platform: process.platform });
  const guardWindow = installQuitFlow({
    runningJobs: () => terminals.foregroundJobs(),
    shutdown: () =>
      Promise.allSettled([
        terminals.shutdown(),
        ...[...ownedProcesses].map((owned) => owned.stop({ graceMs: 3_000 })),
      ]),
    window: () => mainWindow,
  });

  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  void app.whenReady().then(() => {
    registerAppProtocol();
    applyAppSessionPolicy(rendererOrigin);
    installApplicationMenu();
    const router = new IpcRouter(rendererOrigin);
    registerAppBridge(
      router,
      () => workspaceRoot,
      () => mainWindow,
    );
    registerTerminalBridge(router, terminals, () => workspaceRoot);
    registerPreviewBridge(router, () => preview);
    openMainWindow(guardWindow);
    if (previewFixtureRoot) void startFixture(previewFixtureRoot);

    app.on('activate', () => {
      if (!mainWindow) openMainWindow(guardWindow);
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
