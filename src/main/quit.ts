import { app, type BrowserWindow } from 'electron';
import { confirmEnding } from './confirmation';

interface QuitFlowOptions {
  /** Jobs running in terminals that quitting would end. */
  readonly runningJobs: () => Promise<readonly string[]>;
  /** Files edited in the window and not saved, which quitting would lose. */
  readonly unsavedFiles: () => readonly string[];
  /** Called when the window that held those edits is gone. */
  readonly forgetUnsaved: () => void;
  /** Stops everything the runtime owns; the app exits only after it settles. */
  readonly shutdown: () => Promise<unknown>;
  /** The window a confirmation is modal to. */
  readonly window: () => BrowserWindow | undefined;
}

type QuitState = 'idle' | 'confirming' | 'stopping' | 'done';

/**
 * Every quit asks first when it would end running jobs or lose unsaved edits, then waits for owned
 * processes and terminals to stop. Outside macOS, closing the window quits,
 * so it takes the same path; on macOS it asks only before losing unsaved edits. Returns the guard to install on each window.
 */
export function installQuitFlow(options: QuitFlowOptions): (window: BrowserWindow) => void {
  let state: QuitState = 'idle';

  const confirmThenShutDown = async () => {
    try {
      const jobs = await options.runningJobs();
      const unsaved = options.unsavedFiles();
      const contents = options.window()?.webContents;
      if (
        (jobs.length > 0 || unsaved.length > 0) &&
        !(await confirmEnding(contents, { kind: 'quit', jobs, unsaved }))
      ) {
        state = 'idle';
        return;
      }
    } catch (error) {
      console.error('[quit] confirmation failed', error);
      state = 'idle';
      return;
    }
    state = 'stopping';
    try {
      await options.shutdown();
    } catch (error) {
      console.error('[quit] shutdown failed', error);
    }
    state = 'done';
    app.quit();
  };

  app.on('before-quit', (event) => {
    if (state === 'done') return;
    event.preventDefault();
    if (state !== 'idle') return;
    state = 'confirming';
    void confirmThenShutDown();
  });

  return (window) => {
    window.on('closed', options.forgetUnsaved);
    if (process.platform === 'darwin') {
      // The app stays open, but the window's unsaved edits would go with it, so ask first.
      let confirmed = false;
      window.on('close', (event) => {
        const unsaved = options.unsavedFiles();
        if (state !== 'idle' || confirmed || unsaved.length === 0) return;
        event.preventDefault();
        void confirmEnding(window.webContents, { kind: 'close-window', unsaved }).then((close) => {
          if (!close || window.isDestroyed()) return;
          confirmed = true;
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
}
