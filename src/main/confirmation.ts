import { BrowserWindow, dialog, type MessageBoxOptions, type WebContents } from 'electron';

/** An action that would end jobs running in terminals. */
export type Ending =
  | { readonly kind: 'close-terminal'; readonly job: string }
  | { readonly kind: 'quit'; readonly jobs: readonly string[] };

/**
 * Ending a running job loses its unsaved work, so it needs consent; true when
 * given. The dialog is modal to the window showing `contents`, if any.
 */
export async function confirmEnding(
  contents: WebContents | undefined,
  ending: Ending,
): Promise<boolean> {
  const jobs = ending.kind === 'quit' ? ending.jobs : [ending.job];
  const subject = jobs.length === 1 ? jobs[0] : `${jobs.length} jobs`;
  const options: MessageBoxOptions = {
    type: 'warning',
    message:
      ending.kind === 'quit'
        ? `Quit with ${subject} running?`
        : `Close the terminal running ${subject}?`,
    detail: `${listOf(jobs)} will be ended, along with any unsaved work in ${jobs.length === 1 ? 'it' : 'them'}.`,
    buttons: [ending.kind === 'quit' ? 'Quit' : 'Close terminal', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  };
  const window = contents && BrowserWindow.fromWebContents(contents);
  const { response } = await (window
    ? dialog.showMessageBox(window, options)
    : dialog.showMessageBox(options));
  return response === 0;
}

/** "a", "a and b", "a, b and c". */
function listOf(items: readonly string[]): string {
  return new Intl.ListFormat('en', { type: 'conjunction' }).format(items);
}
