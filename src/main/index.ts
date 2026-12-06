import { join } from 'node:path';
import { BrowserWindow, app, nativeTheme } from 'electron';
import { originOf } from '@shared/origin';
import { appOrigin, registerAppProtocol, registerAppScheme } from './app-protocol';
import { applyAppSessionPolicy, applyGlobalWebContentsPolicy } from './security';

// The dev server URL is only honoured for unpackaged builds so an inherited
// environment variable can never point a shipped app at foreign content.
const devServerUrl = app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL'];
const rendererUrl = devServerUrl ?? `${appOrigin}/index.html`;
const rendererOrigin = originOf(rendererUrl) ?? appOrigin;

registerAppScheme();

// Lets tests and multiple development checkouts run with isolated state.
const userDataOverride = process.env['DISNODO_USER_DATA_DIR'];
if (userDataOverride) app.setPath('userData', userDataOverride);

let mainWindow: BrowserWindow | undefined;

function openMainWindow(): void {
  const window = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 760,
    minHeight: 480,
    show: false,
    title: 'Disnodo',
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#151618' : '#f6f6f4',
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
  window.on('closed', () => {
    mainWindow = undefined;
  });
  void window.loadURL(rendererUrl);
  mainWindow = window;
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.enableSandbox();
  applyGlobalWebContentsPolicy();

  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  void app.whenReady().then(() => {
    registerAppProtocol();
    applyAppSessionPolicy(rendererOrigin);
    openMainWindow();
    app.on('activate', () => {
      if (!mainWindow) openMainWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
