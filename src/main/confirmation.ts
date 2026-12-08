import { BrowserWindow, dialog, type MessageBoxOptions, type WebContents } from 'electron';

/** An action that would end jobs running in terminals. */
export type Ending =
  | { readonly kind: 'close-terminal'; readonly job: string }
  | {
      readonly kind: 'archive' | 'forget';
      /** The workspace, or the project, that is archived or forgotten. */
      readonly name: string;
      readonly jobs: readonly string[];
    }
  | {
      readonly kind: 'quit';
      readonly jobs: readonly string[];
      /** Files edited in the window and not saved. */
      readonly unsaved: readonly string[];
    }
  /** Closing the window on macOS, where the app keeps running but the window's edits go. */
  | { readonly kind: 'close-window'; readonly unsaved: readonly string[] };

/**
 * Ending a running job, or quitting with edits not saved, loses work, so it
 * needs consent; true when given. The dialog is modal to the window showing
 * `contents`, if any.
 */
export async function confirmEnding(
  contents: WebContents | undefined,
  ending: Ending,
): Promise<boolean> {
  const jobs =
    ending.kind === 'close-terminal'
      ? [ending.job]
      : ending.kind === 'close-window'
        ? []
        : ending.jobs;
  const unsaved = ending.kind === 'quit' || ending.kind === 'close-window' ? ending.unsaved : [];
  const subject = jobs.length === 1 ? jobs[0] : `${jobs.length} jobs`;
  const files = unsaved.length === 1 ? unsaved[0] : `${unsaved.length} files`;
  const { message, button } =
    jobs.length > 0
      ? promptFor(ending, subject ?? '')
      : ending.kind === 'close-window'
        ? {
            message: `Close the window with unsaved changes in ${files}?`,
            button: 'Close without saving',
          }
        : { message: `Quit with unsaved changes in ${files}?`, button: 'Quit without saving' };
  const details = [
    ...(jobs.length > 0
      ? [
          `${listOf(jobs)} will be ended, along with any unsaved work in ${jobs.length === 1 ? 'it' : 'them'}.`,
        ]
      : []),
    ...(unsaved.length > 0
      ? [`Your edits to ${listOf(unsaved)} were not saved and will be lost.`]
      : []),
  ];
  const options: MessageBoxOptions = {
    type: 'warning',
    message,
    detail: details.join('\n\n'),
    buttons: [button, 'Cancel'],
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

function promptFor(ending: Ending, subject: string): { message: string; button: string } {
  switch (ending.kind) {
    case 'quit':
      return { message: `Quit with ${subject} running?`, button: 'Quit' };
    case 'archive':
      return { message: `Archive ${ending.name} with ${subject} running?`, button: 'Archive' };
    case 'forget':
      return { message: `Forget ${ending.name} with ${subject} running?`, button: 'Forget' };
    case 'close-terminal':
      return { message: `Close the terminal running ${subject}?`, button: 'Close terminal' };
    case 'close-window':
      return { message: 'Close the window?', button: 'Close' };
  }
}

/** "a", "a and b", "a, b and c". */
function listOf(items: readonly string[]): string {
  return new Intl.ListFormat('en', { type: 'conjunction' }).format(items);
}
