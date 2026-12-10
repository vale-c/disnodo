import { BrowserWindow, dialog, type MessageBoxOptions, type WebContents } from 'electron';

/** An action that would end jobs running in terminals, or lose unsaved edits. */
export type Ending =
  | { readonly kind: 'close-terminal'; readonly job: string }
  | {
      readonly kind: 'archive' | 'forget';
      /** The workspace or project. */
      readonly name: string;
      readonly jobs: readonly string[];
    }
  | { readonly kind: 'quit'; readonly jobs: readonly string[]; readonly unsaved: readonly string[] }
  /** On macOS the app outlives the window, but the window's edits go with it. */
  | { readonly kind: 'close-window'; readonly unsaved: readonly string[] };

/** Modal to the window showing `contents`, if any. */
export function messageBox(contents: WebContents | undefined, options: MessageBoxOptions) {
  const window = contents && BrowserWindow.fromWebContents(contents);
  return window ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options);
}

/** True when the user consents to losing the work. */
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
  const running = jobs.length === 1 ? jobs[0] : `${jobs.length} jobs`;
  const files = unsaved.length === 1 ? unsaved[0] : `${unsaved.length} files`;
  const { message, button } = (() => {
    switch (ending.kind) {
      case 'close-terminal':
        return { message: `Close the terminal running ${ending.job}?`, button: 'Close terminal' };
      case 'archive':
        return { message: `Archive ${ending.name} with ${running} running?`, button: 'Archive' };
      case 'forget':
        return { message: `Forget ${ending.name} with ${running} running?`, button: 'Forget' };
      case 'close-window':
        return {
          message: `Close the window with unsaved changes in ${files}?`,
          button: 'Close without saving',
        };
      case 'quit':
        return jobs.length > 0
          ? { message: `Quit with ${running} running?`, button: 'Quit' }
          : { message: `Quit with unsaved changes in ${files}?`, button: 'Quit without saving' };
    }
  })();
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
  const { response } = await messageBox(contents, {
    type: 'warning',
    message,
    detail: details.join('\n\n'),
    buttons: [button, 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  return response === 0;
}

function listOf(items: readonly string[]): string {
  return new Intl.ListFormat('en', { type: 'conjunction' }).format(items);
}
