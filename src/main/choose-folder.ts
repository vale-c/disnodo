import { BrowserWindow, dialog, type WebContents } from 'electron';

export async function chooseFolder(
  contents: WebContents,
  options: Electron.OpenDialogOptions,
): Promise<string | undefined> {
  const window = BrowserWindow.fromWebContents(contents);
  const { canceled, filePaths } = await (window
    ? dialog.showOpenDialog(window, options)
    : dialog.showOpenDialog(options));
  return canceled ? undefined : filePaths[0];
}
