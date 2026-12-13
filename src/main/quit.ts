import { app, BrowserWindow } from 'electron';
import { confirmEnding, confirmUpdateRestart } from './confirmation';

interface QuitFlowOptions {
  readonly runningJobs: () => Promise<readonly string[]>;
  readonly jobsEndingOnRestart: () => readonly string[];
  readonly unsavedFiles: () => readonly string[];
  readonly forgetUnsaved: () => void;
  /** Ends every terminal and service; the app exits once it settles. */
  readonly shutdown: () => Promise<unknown>;
  readonly window: () => BrowserWindow | undefined;
}

export type UpdateRestart = () => Promise<void>;

export type RestartForUpdate = (
  restart: UpdateRestart,
  pendingWork: () => boolean,
  suspend: () => () => void,
) => Promise<void>;

/** Asks before ending running jobs or losing unsaved edits. On macOS closing the window asks only about unsaved edits. */
export function installQuitFlow(options: QuitFlowOptions): {
  readonly guardWindow: (window: BrowserWindow) => void;
  readonly canOpenWindow: () => boolean;
  readonly restartForUpdate: RestartForUpdate;
} {
  let state: 'idle' | 'confirming' | 'confirming-update' | 'stopping' | 'done' = 'idle';

  const confirmed = async () => {
    try {
      const jobs = await options.runningJobs();
      const unsaved = options.unsavedFiles();
      const contents = options.window()?.webContents;
      return (
        (jobs.length === 0 && unsaved.length === 0) ||
        (await confirmEnding(contents, { kind: 'quit', jobs, unsaved }))
      );
    } catch (error) {
      console.error('[quit] confirmation failed', error);
      return false;
    }
  };

  const shutDown = async () => {
    state = 'stopping';
    // Gone at once; stopping what ran can take a few seconds.
    for (const window of BrowserWindow.getAllWindows()) window.hide();
    try {
      await options.shutdown();
    } catch (error) {
      console.error('[quit] shutdown failed', error);
    }
    state = 'done';
    app.quit();
  };

  const confirmThenShutDown = async () => {
    if (await confirmed()) await shutDown();
    else state = 'idle';
  };

  const restartForUpdate: RestartForUpdate = async (restart, pendingWork, suspend) => {
    if (state !== 'idle') return;
    state = 'confirming-update';
    const contents = options.window()?.webContents;
    const blockers = () => ({
      jobs: options.jobsEndingOnRestart(),
      unsaved: options.unsavedFiles(),
      pending: pendingWork(),
    });
    const checkAgain = () => {
      const blocked = blockers();
      if (blocked.jobs.length || blocked.unsaved.length || blocked.pending)
        return confirmUpdateRestart(contents, blocked);
      return undefined;
    };
    let resume: (() => void) | undefined;
    let scheduled = false;
    const window = options.window();
    try {
      if (!(await confirmUpdateRestart(contents, blockers()))) return;
      const blocked = checkAgain();
      if (blocked) {
        await blocked;
        return;
      }

      resume = suspend();
      window?.setEnabled(false);
      await restart();
      scheduled = true;
      await shutDown();
    } finally {
      if (resume && window && !window.isDestroyed()) window.setEnabled(true);
      if (!scheduled) {
        state = 'idle';
        resume?.();
      }
    }
  };

  app.on('before-quit', (event) => {
    if (state === 'done') return;
    event.preventDefault();
    if (state !== 'idle') return;
    state = 'confirming';
    void confirmThenShutDown();
  });

  const guardWindow = (window: BrowserWindow) => {
    window.on('closed', options.forgetUnsaved);
    if (process.platform === 'darwin') {
      let consented = false;
      window.on('close', (event) => {
        if (state === 'confirming-update') {
          event.preventDefault();
          return;
        }
        const unsaved = options.unsavedFiles();
        if (state !== 'idle' || consented || unsaved.length === 0) return;
        event.preventDefault();
        void confirmEnding(window.webContents, { kind: 'close-window', unsaved }).then((close) => {
          if (!close || window.isDestroyed()) return;
          consented = true;
          window.close();
        });
      });
      return;
    }
    window.on('close', (event) => {
      if (state === 'done') return;
      event.preventDefault();
      app.quit();
    });
  };
  return {
    guardWindow,
    canOpenWindow: () => state === 'idle',
    restartForUpdate,
  };
}
