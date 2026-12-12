import { accessSync, constants, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { app, autoUpdater } from 'electron';
import { MacUpdater, type AppUpdater } from 'electron-updater';
import { z } from 'zod';
import { ipc } from '@shared/ipc';
import type { UpdateState } from '@shared/updates';
import {
  AtomicAppImageUpdater,
  InvalidAppImageUpdate,
  relaunchAppImage,
  runningAppImage,
} from './appimage-updater';
import { broadcast, type IpcRouter } from './ipc';
import type { RestartForUpdate, UpdateRestart } from './quit';

function releasedUpdater(): { updater: AppUpdater; restart: UpdateRestart } | undefined {
  if (!app.isPackaged || /^0\.0\.0(?:$|-dev\.)/.test(app.getVersion())) return undefined;
  try {
    if (!statSync(join(process.resourcesPath, 'app-update.yml')).isFile()) return undefined;
  } catch {
    return undefined;
  }
  if (process.platform === 'linux') {
    const image = runningAppImage();
    if (!image) return undefined;
    const updater = new AtomicAppImageUpdater(image);
    let installed = false;
    return {
      updater,
      restart: {
        kind: 'appimage',
        schedule: async () => {
          if (!installed) await updater.installVerified();
          installed = true;
          await relaunchAppImage(image);
        },
      },
    };
  }
  if (process.platform === 'darwin' && writableMacBundle()) {
    const updater = new MacUpdater();
    let prepared = false;
    return {
      updater,
      restart: {
        kind: 'mac',
        prepare: async () => {
          if (!prepared) await prepareMacUpdate();
          prepared = true;
        },
        quitAndInstall: (onError) => {
          autoUpdater.once('error', onError);
          try {
            updater.quitAndInstall();
          } catch (error) {
            autoUpdater.removeListener('error', onError);
            throw error;
          }
        },
      },
    };
  }
  return undefined;
}

function writableMacBundle(): boolean {
  const bundle = resolve(process.resourcesPath, '../..');
  if (!bundle.endsWith('.app') || bundle.includes('/AppTranslocation/')) return false;
  try {
    accessSync(dirname(bundle), constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function prepareMacUpdate(): Promise<void> {
  // MacUpdater has verified the ZIP checksum and started its local feed. Squirrel verifies
  // the app's signature and stages it on demand, from the feed set up by MacUpdater.
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      autoUpdater.removeListener('update-downloaded', downloaded);
      autoUpdater.removeListener('update-not-available', unavailable);
      autoUpdater.removeListener('error', failed);
    };
    const downloaded = () => {
      cleanup();
      resolve();
    };
    const unavailable = () => {
      cleanup();
      reject(new Error('macOS did not stage the downloaded update.'));
    };
    const failed = (error: Error) => {
      cleanup();
      reject(error);
    };
    autoUpdater.once('update-downloaded', downloaded);
    autoUpdater.once('update-not-available', unavailable);
    autoUpdater.once('error', failed);
    try {
      autoUpdater.checkForUpdates();
    } catch (error) {
      cleanup();
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

export function registerUpdateBridge(
  router: IpcRouter,
  restartForUpdate: RestartForUpdate,
  reopenWindow: () => void,
): void {
  const release = releasedUpdater();
  let state: UpdateState = { kind: release ? 'idle' : 'disabled' };
  const none = z.tuple([]);
  const update = (next: UpdateState) => {
    state = next;
    broadcast(ipc.updates.onChanged, state);
  };
  release?.updater.on('error', (error: Error) => {
    console.error('[updates]', error);
  });
  if (release) {
    const { updater } = release;
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    updater.allowDowngrade = false;
    updater.on('download-progress', ({ percent }) => {
      if (state.kind !== 'downloading' || !Number.isFinite(percent)) return;
      const progress = Math.round(Math.max(0, Math.min(percent, 100)));
      if (progress !== state.percent) update({ ...state, percent: progress });
    });
  }

  router.handle(ipc.updates.state, none, () => state);
  router.handle(ipc.updates.check, none, async () => {
    if (
      !release ||
      !(
        state.kind === 'idle' ||
        state.kind === 'up-to-date' ||
        (state.kind === 'failed' && state.action === 'check')
      )
    )
      return;
    update({ kind: 'checking' });
    try {
      const checked = await release.updater.checkForUpdates();
      if (!checked) throw new Error('The update provider is unavailable.');
      update(
        checked.isUpdateAvailable
          ? { kind: 'available', version: checked.updateInfo.version }
          : { kind: 'up-to-date' },
      );
    } catch {
      update({
        kind: 'failed',
        action: 'check',
        message: 'Couldn’t check for updates. Check your connection and try again.',
      });
    }
  });
  router.handle(ipc.updates.download, none, async () => {
    if (
      !release ||
      !(state.kind === 'available' || (state.kind === 'failed' && state.action === 'download'))
    )
      return;
    const { version } = state;
    update({ kind: 'downloading', version, percent: 0 });
    try {
      await release.updater.downloadUpdate();
      update({ kind: 'ready', version });
    } catch {
      update({
        kind: 'failed',
        action: 'download',
        version,
        message: 'Couldn’t download the update. Try again.',
      });
    }
  });
  router.handle(ipc.updates.restart, none, async () => {
    if (
      !release ||
      !(state.kind === 'ready' || (state.kind === 'failed' && state.action === 'restart'))
    )
      return;
    const { version } = state;
    update({ kind: 'restarting', version });
    try {
      await restartForUpdate(
        release.restart,
        () => router.hasPendingWork(ipc.updates.restart),
        () => router.suspend(),
        reopenWindow,
      );
      update({ kind: 'ready', version });
    } catch (error) {
      console.error('[updates] restart failed', error);
      if (error instanceof InvalidAppImageUpdate) {
        update({
          kind: 'failed',
          action: 'download',
          version,
          message: 'The downloaded update failed verification. Try downloading it again.',
        });
        return;
      }
      update({
        kind: 'failed',
        action: 'restart',
        version,
        message: 'Couldn’t install the update. Disnodo is still running. Try again.',
      });
    }
  });
}
