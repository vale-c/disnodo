import { app, type BrowserWindow } from 'electron';
import { confirmEnding } from './confirmation';

interface QuitFlowOptions {
  /** With `everything`, every terminal's; otherwise those that do not outlive the app. */
  readonly runningJobs: (everything: boolean) => Promise<readonly string[]>;
  readonly unsavedFiles: () => readonly string[];
  /** The window that held the unsaved edits is gone. */
  readonly forgetUnsaved: () => void;
  /** With `everything`, also the sessions that would keep running. The app exits once it settles. */
  readonly shutdown: (everything: boolean) => Promise<unknown>;
  readonly window: () => BrowserWindow | undefined;
}

/**
 * A quit asks first when it would end running jobs or lose unsaved edits, then waits for what the
 * app owns to stop. Outside macOS closing the window quits; on macOS it asks only before losing
 * unsaved edits.
 */
export function installQuitFlow(options: QuitFlowOptions): {
  readonly guardWindow: (window: BrowserWindow) => void;
  readonly quitAndStopAll: () => void;
} {
  let state: 'idle' | 'confirming' | 'stopping' | 'done' = 'idle';
  let everything = false;

  const confirmed = async () => {
    try {
      const jobs = await options.runningJobs(everything);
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

  const confirmThenShutDown = async () => {
    if (!(await confirmed())) {
      state = 'idle';
      everything = false;
      return;
    }
    state = 'stopping';
    try {
      await options.shutdown(everything);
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

  const guardWindow = (window: BrowserWindow) => {
    window.on('closed', options.forgetUnsaved);
    if (process.platform === 'darwin') {
      let consented = false;
      window.on('close', (event) => {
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
    quitAndStopAll: () => {
      if (state !== 'idle') return;
      everything = true;
      app.quit();
    },
  };
}
