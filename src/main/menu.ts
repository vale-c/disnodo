import { Menu } from 'electron';

/**
 * Electron's default menu binds accelerators such as Ctrl+R (reload) and
 * Ctrl+W (close) that would steal keys from the terminal. Outside macOS the
 * app has no menu; on macOS the menu keeps only the standard app, edit and
 * window roles, without reload or close accelerators.
 */
export function installApplicationMenu(): void {
  if (process.platform !== 'darwin') {
    Menu.setApplicationMenu(null);
    return;
  }
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: 'appMenu' },
      { role: 'editMenu' },
      { label: 'Window', submenu: [{ role: 'minimize' }, { role: 'zoom' }, { role: 'front' }] },
    ]),
  );
}
