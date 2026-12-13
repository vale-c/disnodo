import { BrowserWindow, dialog } from 'electron';
import { z } from 'zod';
import { ipc } from '@shared/ipc';
import type { WorkspaceId } from '@shared/workspace';
import type { WorkspaceManager } from '../core/workspace/manager';
import { readTheme } from './read-theme';
import { loadThemePack, openVsxId, searchThemes, themeSearchQuery } from './open-vsx-themes';
import { attempt, type IpcRouter } from './ipc';

const workspace = z
  .uuid()
  .transform((id) => id as WorkspaceId)
  .nullable();

export function registerThemePicker(router: IpcRouter, workspaces: WorkspaceManager): void {
  router.handle(ipc.settings.searchThemes, z.tuple([themeSearchQuery]), ([query]) =>
    attempt(() => searchThemes(query)),
  );
  router.handle(ipc.settings.loadThemePack, z.tuple([openVsxId, openVsxId]), ([namespace, name]) =>
    attempt(() => loadThemePack(namespace, name)),
  );
  router.handle(ipc.settings.pickTheme, z.tuple([workspace]), ([id], contents) =>
    attempt(async () => {
      const window = BrowserWindow.fromWebContents(contents);
      let defaultPath: string | undefined;
      if (id) {
        try {
          defaultPath = workspaces.taskPath(id);
        } catch {
          // A task can disappear while Settings is open. The picker can still open.
        }
      }
      const options: Electron.OpenDialogOptions = {
        title: 'Choose a theme file',
        ...(defaultPath && { defaultPath }),
        filters: [{ name: 'Theme JSON', extensions: ['json', 'jsonc'] }],
        properties: ['openFile'],
      };
      const {
        canceled,
        filePaths: [path],
      } = await (window ? dialog.showOpenDialog(window, options) : dialog.showOpenDialog(options));
      if (canceled || !path) return null;
      return readTheme(path);
    }),
  );
}
