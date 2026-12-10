import { app, BrowserWindow } from 'electron';
import { confirmEnding } from './confirmation';

interface QuitFlowOptions {
  readonly runningJobs: () => Promise<readonly string[]>;
  readonly unsavedFiles: () => readonly string[];
  readonly forgetUnsaved: () => void;
  /** Ends every terminal and service; the app exits once it settles. */
  readonly shutdown: () => Promise<unknown>;
  readonly window: () => BrowserWindow | undefined;
}

/** Asks before ending running jobs or losing unsaved edits. On macOS closing the window asks only about unsaved edits. */
export function installQuitFlow(options: QuitFlowOptions): {
  readonly guardWindow: (window: BrowserWindow) => void;
} {
  let state: 'idle' | 'confirming' | 'stopping' | 'done' = 'idle';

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

  const confirmThenShutDown = async () => {
    if (!(await confirmed())) {
      state = 'idle';
      return;
    }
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
  return { guardWindow };
}
